export type StrokePoint = { x: number; y: number };
export type PointerSample = { id: number; point: StrokePoint };

export class PointerStrokes<T> {
  private active = new Map<number, { value: T; points: StrokePoint[] }>();

  reset() { this.active.clear(); }

  down(sample: PointerSample, value: T) {
    this.active.set(sample.id, { value, points: [sample.point] });
  }

  move(sample: PointerSample) {
    this.active.get(sample.id)?.points.push(sample.point);
  }

  up(id: number, cancelled = false) {
    const stroke = this.active.get(id);
    this.active.delete(id);
    return stroke && !cancelled ? { value: stroke.value, points: stroke.points } : null;
  }

  previews() {
    return [...this.active].map(([id, stroke]) => ({ id, value: stroke.value, points: [...stroke.points] }));
  }
}
