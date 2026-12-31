import hashlib
import importlib.metadata
import json
import math
import os
from pathlib import Path

import regex

from gate import PriorityGate


MODEL = "google/embeddinggemma-2"
REVISION = "f9972ac22e696a105c482202646979e33e4b5a1e"


def configuration_id(configuration):
    raw = json.dumps(configuration, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def verify_assets(directory, checksums):
    root = Path(directory).resolve(strict=True)
    if not checksums or "model.safetensors" not in checksums:
        raise ValueError("Missing verified model assets.")
    for name, expected in checksums.items():
        relative = Path(name)
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("Invalid model asset path.")
        path = (root / relative).resolve(strict=True)
        if not path.is_relative_to(root) or not path.is_file():
            raise ValueError("Invalid model asset path.")
        digest = hashlib.sha256()
        with path.open("rb") as handle:
            for block in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(block)
        if digest.hexdigest() != expected:
            raise ValueError("Model asset checksum mismatch.")
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if rel.parts[0] == ".cache" and len(rel.parts) >= 2 and rel.parts[1] == "huggingface":
            continue
        if rel.as_posix() not in checksums:
            raise ValueError("Unverified model asset.")


class TextOnlyGemmaModel:
    def __init__(self, model, tokenizer, max_seq_length):
        self.model = model
        self.tokenizer = tokenizer
        self.max_seq_length = max_seq_length

    def encode(self, texts, prompt="", normalize_embeddings=True, batch_size=1):
        import torch
        import torch.nn.functional as F

        inputs = [prompt + text for text in texts]
        encoded = self.tokenizer(
            inputs,
            return_tensors="pt",
            padding=True,
            truncation=True,
            max_length=self.max_seq_length,
        )
        with torch.inference_mode():
            outputs = self.model(**encoded)
            hidden = outputs.last_hidden_state
            mask = encoded["attention_mask"].unsqueeze(-1).to(hidden.dtype)
            pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
            if normalize_embeddings:
                pooled = F.normalize(pooled, p=2, dim=-1)
        return pooled.cpu()


def load_text_model(directory, configuration, checksums):
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    from transformers.models.auto.configuration_auto import CONFIG_MAPPING
    if "embedding_gemma2" not in CONFIG_MAPPING:
        raise RuntimeError("Installed runtime does not support EmbeddingGemma 2.")
    if configuration["model"] != MODEL or configuration["revision"] != REVISION:
        raise ValueError("Unapproved model identity.")
    runtime = ";".join(f"{name}/{importlib.metadata.version(name)}" for name in ("sentence-transformers", "transformers", "torch"))
    if configuration["runtime"] != runtime or configuration["precision"] != "float32":
        raise ValueError("Runtime identity mismatch.")
    if checksums.get("model.safetensors") != configuration["artifactSha256"]:
        raise ValueError("Artifact identity mismatch.")
    verify_assets(directory, checksums)
    from transformers import AutoConfig, AutoModel, AutoTokenizer
    import torch
    config = AutoConfig.from_pretrained(str(directory), local_files_only=True, trust_remote_code=False)
    config.vision_config = None
    config.audio_config = None
    tokenizer = AutoTokenizer.from_pretrained(str(directory), local_files_only=True, trust_remote_code=False)
    model = AutoModel.from_pretrained(
        str(directory),
        config=config,
        local_files_only=True,
        trust_remote_code=False,
        use_safetensors=True,
        dtype=torch.float32,
    )
    model.eval()
    return TextOnlyGemmaModel(model, tokenizer, configuration["tokenBudget"])


def utf16_offset(text, offset):
    return len(text[:offset].encode("utf-16-le")) // 2


class GemmaEncoder:
    def __init__(self, model, configuration):
        self.model = model
        self.configuration = configuration
        self.configuration_id = configuration_id(configuration)
        self.gate = PriorityGate()

    def _prefix(self, task, title=None):
        if task == "query":
            return self.configuration["queryPrompt"]
        if task == "memory":
            return self.configuration["memoryPrompt"]
        if task == "document":
            return self.configuration["documentPrompt"].replace("{title}", title if title and self.configuration["includeTitle"] else "none")
        raise ValueError("Invalid embedding task.")

    def _encode(self, task, text, title=None):
        prefix = self._prefix(task, title)
        if len(self.model.tokenizer.encode(prefix + text, add_special_tokens=True)) > self.configuration["tokenBudget"]:
            raise ValueError("Embedding input exceeds token budget.")
        with self.gate.turn(high=task == "query"):
            vector = self.model.encode([prefix + text], prompt="", normalize_embeddings=True, batch_size=1)[0].tolist()
        if len(vector) != 768 or not all(math.isfinite(value) for value in vector) or abs(math.sqrt(sum(v * v for v in vector)) - 1) > 0.01:
            raise ValueError("Invalid embedding output.")
        return vector

    def embed(self, task, texts):
        if not isinstance(texts, list) or not 1 <= len(texts) <= 32:
            raise ValueError("Invalid embedding input.")
        if any(not isinstance(text, str) or not text or len(text.encode("utf-16-le")) // 2 > self.configuration["maxCharacters"] for text in texts):
            raise ValueError("Invalid embedding input.")
        return {"configurationId": self.configuration_id, "task": task, "vectors": [self._encode(task, text) for text in texts]}

    def passages(self, text, title=None):
        if not isinstance(text, str) or not text or len(text.encode("utf-16-le")) // 2 > self.configuration["maxCharacters"]:
            raise ValueError("Invalid passage input.")
        if title is not None and (not isinstance(title, str) or len(title) > 200):
            raise ValueError("Invalid passage title.")
        offsets = self.model.tokenizer(text, add_special_tokens=False, return_offsets_mapping=True)["offset_mapping"]
        boundaries = {0, len(text)}
        boundaries.update(match.end() for match in regex.finditer(r"\X", text))
        overhead = max(len(self.model.tokenizer.encode(self._prefix(task, title), add_special_tokens=True)) for task in ("document", "memory"))
        window = self.configuration["tokenBudget"] - overhead
        stride = window - self.configuration["overlapTokens"]
        if stride < 1:
            raise ValueError("Prompt leaves no passage budget.")
        passages = []
        start_token = 0
        while start_token < len(offsets):
            if len(passages) // 2 >= self.configuration["maxPassages"]:
                raise ValueError("Piece exceeds configured passage coverage.")
            end_token = min(start_token + window, len(offsets))
            start = offsets[start_token][0]
            end = offsets[end_token - 1][1]
            while start not in boundaries:
                start -= 1
            while end not in boundaries:
                end += 1
            for task in ("document", "memory"):
                passages.append({
                    "task": task, "start": utf16_offset(text, start), "end": utf16_offset(text, end),
                    "vector": self._encode(task, text[start:end], title),
                })
            if end_token == len(offsets):
                break
            start_token += stride
        return {"configurationId": self.configuration_id, "passages": passages}
