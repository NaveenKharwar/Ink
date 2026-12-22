export type ContactPoint = { x: number; y: number };
export type ContactSample = { id: number; type: string; width: number; height: number; clientX: number; clientY: number; point: ContactPoint; time?: number };
type Contact<T> = { id: number; type: string; size: number; initialSize: number; started: number; startX: number; startY: number; x: number; y: number; movement: number; samples: number; edge: boolean; largeSamples: number; growingSamples: number; relativeSamples: number; rejected: boolean; points: ContactPoint[]; value: T };

// A reported 1×1 contact may mean that the device provides no contact geometry.
const LARGE_CONTACT = 45;
const RELATIVE_SIZE = 2.5;
const TOUCH_BUFFER_MS = 40;
const PEN_COOLDOWN_MS = 400;

function contactSize(sample: ContactSample) {
  return Math.sqrt(Math.max(0, sample.width) * Math.max(0, sample.height));
}

export class PalmRejection<T> {
  private contacts = new Map<number, Contact<T>>();
  private maxTouchSize: number;
  private fingerMode: boolean;
  private lastPenEnd = -Infinity;
  private now = 0;

  constructor(options?: { maxTouchSize?: number; fingerMode?: boolean }) {
    this.maxTouchSize = options?.maxTouchSize ?? LARGE_CONTACT;
    this.fingerMode = options?.fingerMode ?? false;
  }

  reset() { this.contacts.clear(); this.lastPenEnd = -Infinity; }

  private classify() {
    const all = [...this.contacts.values()];
    const penActive = all.some((contact) => contact.type === "pen" && !contact.rejected);
    const rejected = new Set<number>();
    for (const contact of all) {
      if (contact.rejected || contact.type !== "touch") continue;
      if (penActive) { rejected.add(contact.id); continue; }
      if (this.fingerMode) continue;
      const smaller = all.some((other) => other.id !== contact.id && !other.rejected && other.type === "touch" && other.size > 1 && other.size * RELATIVE_SIZE <= contact.size);
      contact.relativeSamples = contact.size >= 6 && smaller ? contact.relativeSamples + 1 : 0;
      const stationary = contact.samples >= 2 && contact.movement < 2 && this.now - contact.started >= (contact.edge ? 90 : 120);
      const nearby = all.some((other) => other.id !== contact.id && !other.rejected && other.type === "touch" && other.samples >= 2 && other.movement < 2 && Math.hypot(other.x - contact.x, other.y - contact.y) < 28);
      const moving = all.some((other) => other.id !== contact.id && !other.rejected && other.movement >= 8);
      if (contact.relativeSamples >= 2 || (stationary && nearby && moving)) rejected.add(contact.id);
    }
    for (const contact of all) if (rejected.has(contact.id)) contact.rejected = true;
  }

  down(sample: ContactSample, value: T) {
    this.now = sample.time ?? performance.now();
    const size = contactSize(sample);
    const broad = !this.fingerMode && sample.type === "touch" && (size >= this.maxTouchSize || this.now - this.lastPenEnd < PEN_COOLDOWN_MS);
    const edge = sample.point.x < 70 || sample.point.x > 930 || sample.point.y > 1260;
    this.contacts.set(sample.id, { id: sample.id, type: sample.type, size, initialSize: size, started: this.now, startX: sample.clientX, startY: sample.clientY, x: sample.clientX, y: sample.clientY, movement: 0, samples: 1, edge, largeSamples: 0, growingSamples: 0, relativeSamples: 0, rejected: broad, points: [sample.point], value });
    this.classify();
    return this.previews();
  }

  move(sample: ContactSample) {
    this.now = sample.time ?? performance.now();
    const contact = this.contacts.get(sample.id);
    if (!contact || contact.rejected) return this.previews();
    contact.x = sample.clientX;
    contact.y = sample.clientY;
    contact.movement = Math.max(contact.movement, Math.hypot(sample.clientX - contact.startX, sample.clientY - contact.startY));
    contact.samples++;
    contact.size = contactSize(sample);
    contact.largeSamples = !this.fingerMode && contact.type === "touch" && contact.size >= this.maxTouchSize ? contact.largeSamples + 1 : 0;
    const growing = !this.fingerMode && contact.type === "touch" && contact.initialSize > 1 && this.now - contact.started <= 350 && contact.size >= 8 && contact.size >= contact.initialSize * RELATIVE_SIZE;
    contact.growingSamples = growing ? contact.growingSamples + 1 : 0;
    if (contact.largeSamples >= 2 || contact.growingSamples >= 2) contact.rejected = true;
    if (!contact.rejected) contact.points.push(sample.point);
    this.classify();
    return this.previews();
  }

  up(id: number, cancelled = false, time = performance.now()) {
    const contact = this.contacts.get(id);
    this.contacts.delete(id);
    this.now = time;
    if (contact?.type === "pen") this.lastPenEnd = time;
    return contact && !contact.rejected && !cancelled ? { value: contact.value, points: [...contact.points] } : null;
  }

  previews() {
    return [...this.contacts.values()].filter((contact) => !contact.rejected && (contact.type !== "touch" || this.now - contact.started >= TOUCH_BUFFER_MS)).map((contact) => ({ id: contact.id, value: contact.value, points: [...contact.points] }));
  }
}
