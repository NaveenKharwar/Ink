import hashlib
from types import SimpleNamespace

import pytest

from gemma import GemmaEncoder, TextOnlyGemmaModel, configuration_id, load_text_model, runtime_identity, verify_assets


class Tokenizer:
    def encode(self, text, **kwargs):
        return list(text)

    def __call__(self, text, **kwargs):
        return {"offset_mapping": [(i, i + 1) for i in range(len(text))]}


class Model:
    tokenizer = Tokenizer()

    def __init__(self):
        self.calls = []

    def encode(self, texts, **kwargs):
        self.calls.append((texts, kwargs))
        return [SimpleNamespace(tolist=lambda: [1.0] + [0.0] * 767)]


@pytest.fixture
def encoder():
    configuration = {
        "queryPrompt": "q: ", "documentPrompt": "title: {title} | text: ", "memoryPrompt": "m: ",
        "includeTitle": True, "tokenBudget": 64, "overlapTokens": 8, "maxPassages": 16, "maxCharacters": 20000,
    }
    return GemmaEncoder(Model(), configuration)


def test_task_prompts_and_identity(encoder):
    answer = encoder.embed("query", ["synthetic query"])
    assert answer["configurationId"] == configuration_id(encoder.configuration)
    assert answer["task"] == "query"
    assert encoder.model.calls[0][0] == ["q: synthetic query"]
    assert encoder.model.calls[0][1]["prompt"] == ""
    with pytest.raises(ValueError):
        encoder.embed("unknown", ["synthetic query"])


def test_exact_utf16_spans_and_separate_memory_encoding(encoder):
    text = "पहली\n👩🏽‍💻 cafe\u0301\nआखिरी"
    out = encoder.passages(text, "fixture")
    assert {p["task"] for p in out["passages"]} == {"document", "memory"}
    encoded = text.encode("utf-16-le")
    for passage in out["passages"]:
        exact = encoded[passage["start"] * 2:passage["end"] * 2].decode("utf-16-le")
        assert exact in text
    assert any(call[0][0].startswith("title: fixture | text: ") for call in encoder.model.calls)
    assert any(call[0][0].startswith("m: ") for call in encoder.model.calls)


def test_limits_fail_without_silent_truncation(encoder):
    with pytest.raises(ValueError):
        encoder.embed("query", ["x" * 100])
    with pytest.raises(ValueError):
        encoder.passages("x" * 10000)
    with pytest.raises(ValueError):
        encoder.passages("fixture", "x" * 201)


def test_assets_require_checksums_and_reject_extra_files(tmp_path):
    weights = tmp_path / "model.safetensors"
    weights.write_bytes(b"synthetic model bytes")
    checksums = {"model.safetensors": hashlib.sha256(weights.read_bytes()).hexdigest()}
    verify_assets(tmp_path, checksums)
    hf_cache = tmp_path / ".cache" / "huggingface" / "download"
    hf_cache.mkdir(parents=True)
    (hf_cache / "model.safetensors.lock").write_text("")
    verify_assets(tmp_path, checksums)
    (tmp_path / "unverified.py").write_text("pass")
    with pytest.raises(ValueError, match="Unverified"):
        verify_assets(tmp_path, checksums)
    with pytest.raises(ValueError):
        verify_assets(tmp_path, {"../outside": "x", **checksums})


def test_loader_fails_before_weights_on_unsupported_runtime(tmp_path, monkeypatch):
    for name in ("HF_HUB_OFFLINE", "HF_HUB_DISABLE_TELEMETRY", "TRANSFORMERS_OFFLINE"):
        monkeypatch.setenv(name, "1")
    from transformers.models.auto.configuration_auto import CONFIG_MAPPING
    if "embedding_gemma2" in CONFIG_MAPPING:
        with pytest.raises((KeyError, ValueError)):
            load_text_model(tmp_path, {}, {})
    else:
        with pytest.raises(RuntimeError, match="does not support"):
            load_text_model(tmp_path, {}, {})


def test_text_only_gemma_model_mean_pools_and_normalizes():
    import torch

    class FakeTokenizer:
        def __call__(self, texts, **kwargs):
            assert kwargs["max_length"] == 64
            return {
                "input_ids": torch.tensor([[1, 2, 0]]),
                "attention_mask": torch.tensor([[1, 1, 0]]),
            }

    class FakeModel:
        def __call__(self, **kwargs):
            return SimpleNamespace(last_hidden_state=torch.tensor([[[3.0, 0.0], [3.0, 8.0], [99.0, 99.0]]]))

    wrapper = TextOnlyGemmaModel(FakeModel(), FakeTokenizer(), 64)
    out = wrapper.encode(["fixture"], prompt="q: ", normalize_embeddings=True)[0].tolist()
    assert abs(out[0] - 0.6) < 1e-5
    assert abs(out[1] - 0.8) < 1e-5


def test_runtime_identity_strips_local_build_suffix(monkeypatch):
    import importlib.metadata

    versions = {"sentence-transformers": "6.3.0", "transformers": "5.27.1", "torch": "2.14.0+cpu"}
    monkeypatch.setattr(importlib.metadata, "version", lambda name: versions[name])
    assert runtime_identity() == "sentence-transformers/6.3.0;transformers/5.27.1;torch/2.14.0"


def test_load_text_model_does_not_mutate_offline_env(tmp_path, monkeypatch):
    monkeypatch.delenv("HF_HUB_OFFLINE", raising=False)
    monkeypatch.delenv("TRANSFORMERS_OFFLINE", raising=False)
    with pytest.raises((KeyError, ValueError, RuntimeError)):
        load_text_model(tmp_path, {}, {})
    import os
    assert "HF_HUB_OFFLINE" not in os.environ
    assert "TRANSFORMERS_OFFLINE" not in os.environ
