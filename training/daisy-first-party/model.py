#!/usr/bin/env python3
"""First-party decoder-only transformer, backward pass, and Adam optimizer.

Sized for a tiny smoke configuration. Real corpus training stays behind the
owner authorization gate. Standard library only.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass
from typing import Any


def _zeros(rows: int, cols: int) -> list[list[float]]:
    return [[0.0 for _ in range(cols)] for _ in range(rows)]


def _randn(rng: random.Random, rows: int, cols: int, scale: float) -> list[list[float]]:
    return [[rng.gauss(0.0, scale) for _ in range(cols)] for _ in range(rows)]


def _clone(matrix: list[list[float]]) -> list[list[float]]:
    return [row[:] for row in matrix]


def _add_inplace(target: list[list[float]], source: list[list[float]]) -> None:
    for i, row in enumerate(source):
        dest = target[i]
        for j, value in enumerate(row):
            dest[j] += value


def _matmul(left: list[list[float]], right: list[list[float]]) -> list[list[float]]:
    rows = len(left)
    inner = len(right)
    cols = len(right[0])
    out = _zeros(rows, cols)
    for i in range(rows):
        left_row = left[i]
        out_row = out[i]
        for k in range(inner):
            scale = left_row[k]
            right_row = right[k]
            for j in range(cols):
                out_row[j] += scale * right_row[j]
    return out


def _transpose(matrix: list[list[float]]) -> list[list[float]]:
    return [list(col) for col in zip(*matrix)]


def _softmax(logits: list[float]) -> list[float]:
    peak = max(logits)
    exps = [math.exp(value - peak) for value in logits]
    total = sum(exps)
    return [value / total for value in exps]


@dataclass
class ModelConfig:
    vocab_size: int = 32
    seq_len: int = 8
    d_model: int = 8
    n_heads: int = 2
    n_layers: int = 1
    d_ff: int = 16
    seed: int = 7

    def validate(self) -> None:
        if self.d_model % self.n_heads != 0:
            raise ValueError("d_model must be divisible by n_heads")
        if min(self.vocab_size, self.seq_len, self.d_model, self.n_heads, self.n_layers, self.d_ff) <= 0:
            raise ValueError("model dimensions must be positive")
        params = (
            self.vocab_size * self.d_model
            + self.seq_len * self.d_model
            + self.n_layers * (4 * self.d_model * self.d_model + 2 * self.d_model * self.d_ff)
            + self.d_model * self.vocab_size
        )
        if params > 50_000_000:
            raise ValueError("configuration exceeds the tens-of-millions parameter ceiling")


class TinyDecoderLM:
    """Minimal causal transformer with an in-house backward pass."""

    def __init__(self, config: ModelConfig) -> None:
        config.validate()
        self.config = config
        rng = random.Random(config.seed)
        scale = 0.08
        d_model = config.d_model
        self.params: dict[str, list[list[float]]] = {
            "tok": _randn(rng, config.vocab_size, d_model, scale),
            "pos": _randn(rng, config.seq_len, d_model, scale),
            "head": _randn(rng, d_model, config.vocab_size, scale),
        }
        for layer in range(config.n_layers):
            prefix = f"l{layer}."
            self.params[prefix + "wq"] = _randn(rng, d_model, d_model, scale)
            self.params[prefix + "wk"] = _randn(rng, d_model, d_model, scale)
            self.params[prefix + "wv"] = _randn(rng, d_model, d_model, scale)
            self.params[prefix + "wo"] = _randn(rng, d_model, d_model, scale)
            self.params[prefix + "w1"] = _randn(rng, d_model, config.d_ff, scale)
            self.params[prefix + "w2"] = _randn(rng, config.d_ff, d_model, scale)
        self.grads = {name: _zeros(len(value), len(value[0])) for name, value in self.params.items()}

    def zero_grad(self) -> None:
        for name, value in self.params.items():
            self.grads[name] = _zeros(len(value), len(value[0]))

    def _layer_norm(self, rows: list[list[float]]) -> tuple[list[list[float]], list[dict[str, Any]]]:
        eps = 1e-5
        out: list[list[float]] = []
        cache: list[dict[str, Any]] = []
        width = len(rows[0])
        for row in rows:
            mean = sum(row) / width
            var = sum((value - mean) ** 2 for value in row) / width
            inv = 1.0 / math.sqrt(var + eps)
            normed = [(value - mean) * inv for value in row]
            out.append(normed)
            cache.append({"row": row, "mean": mean, "inv": inv, "normed": normed})
        return out, cache

    def _layer_norm_backward(self, dout: list[list[float]], cache: list[dict[str, Any]]) -> list[list[float]]:
        dx: list[list[float]] = []
        width = len(dout[0])
        for grad_row, item in zip(dout, cache):
            inv = item["inv"]
            normed = item["normed"]
            sum_dout = sum(grad_row)
            sum_dout_norm = sum(g * n for g, n in zip(grad_row, normed))
            dx.append([
                (inv / width) * (width * grad_row[j] - sum_dout - normed[j] * sum_dout_norm)
                for j in range(width)
            ])
        return dx

    def forward(self, tokens: list[int]) -> tuple[list[list[float]], dict[str, Any]]:
        config = self.config
        if not tokens or len(tokens) > config.seq_len:
            raise ValueError("token sequence length is out of range")
        length = len(tokens)
        hidden = []
        for index, token in enumerate(tokens):
            if token < 0 or token >= config.vocab_size:
                raise ValueError(f"token {token} is outside the vocabulary")
            hidden.append([
                self.params["tok"][token][dim] + self.params["pos"][index][dim]
                for dim in range(config.d_model)
            ])
        cache: dict[str, Any] = {"tokens": tokens[:], "layers": []}
        head_dim = config.d_model // config.n_heads
        for layer in range(config.n_layers):
            prefix = f"l{layer}."
            normed, ln1 = self._layer_norm(hidden)
            query = _matmul(normed, self.params[prefix + "wq"])
            key = _matmul(normed, self.params[prefix + "wk"])
            value = _matmul(normed, self.params[prefix + "wv"])
            attended = _zeros(length, config.d_model)
            attn_cache = []
            scale = 1.0 / math.sqrt(head_dim)
            for head in range(config.n_heads):
                start = head * head_dim
                stop = start + head_dim
                head_cache = []
                for t in range(length):
                    scores = []
                    for s in range(t + 1):
                        score = sum(query[t][start + k] * key[s][start + k] for k in range(head_dim)) * scale
                        scores.append(score)
                    weights = _softmax(scores)
                    for k in range(head_dim):
                        attended[t][start + k] = sum(weights[s] * value[s][start + k] for s in range(t + 1))
                    head_cache.append({"weights": weights, "scores": scores})
                attn_cache.append(head_cache)
            projected = _matmul(attended, self.params[prefix + "wo"])
            hidden = [
                [hidden[t][d] + projected[t][d] for d in range(config.d_model)]
                for t in range(length)
            ]
            ff_in, ln2 = self._layer_norm(hidden)
            ff_hidden_pre = _matmul(ff_in, self.params[prefix + "w1"])
            ff_hidden = [[value if value > 0.0 else 0.0 for value in row] for row in ff_hidden_pre]
            ff_out = _matmul(ff_hidden, self.params[prefix + "w2"])
            hidden = [
                [hidden[t][d] + ff_out[t][d] for d in range(config.d_model)]
                for t in range(length)
            ]
            cache["layers"].append({
                "ln1": ln1,
                "normed": normed,
                "query": query,
                "key": key,
                "value": value,
                "attended": attended,
                "attn": attn_cache,
                "ln2": ln2,
                "ff_in": ff_in,
                "ff_hidden_pre": ff_hidden_pre,
                "ff_hidden": ff_hidden,
                "hidden_after": hidden,
            })
        final, ln_f = self._layer_norm(hidden)
        logits = _matmul(final, self.params["head"])
        cache["ln_f"] = ln_f
        cache["final"] = final
        cache["hidden"] = hidden
        return logits, cache

    def loss_and_backward(self, tokens: list[int], targets: list[int]) -> float:
        if len(tokens) != len(targets):
            raise ValueError("tokens and targets must have the same length")
        logits, cache = self.forward(tokens)
        length = len(tokens)
        vocab = self.config.vocab_size
        d_model = self.config.d_model
        loss = 0.0
        dlogits = _zeros(length, vocab)
        for t in range(length):
            probs = _softmax(logits[t])
            target = targets[t]
            loss -= math.log(max(probs[target], 1e-12))
            for v in range(vocab):
                dlogits[t][v] = probs[v]
            dlogits[t][target] -= 1.0
        loss /= length
        for t in range(length):
            for v in range(vocab):
                dlogits[t][v] /= length

        dfinal = _matmul(dlogits, _transpose(self.params["head"]))
        dhead = _matmul(_transpose(cache["final"]), dlogits)
        _add_inplace(self.grads["head"], dhead)
        dhidden = self._layer_norm_backward(dfinal, cache["ln_f"])

        head_dim = d_model // self.config.n_heads
        scale = 1.0 / math.sqrt(head_dim)
        for layer in range(self.config.n_layers - 1, -1, -1):
            prefix = f"l{layer}."
            item = cache["layers"][layer]
            dff_out = [row[:] for row in dhidden]
            dw2 = _matmul(_transpose(item["ff_hidden"]), dff_out)
            _add_inplace(self.grads[prefix + "w2"], dw2)
            dff_hidden = _matmul(dff_out, _transpose(self.params[prefix + "w2"]))
            dff_pre = [
                [dff_hidden[t][j] if item["ff_hidden_pre"][t][j] > 0.0 else 0.0 for j in range(self.config.d_ff)]
                for t in range(length)
            ]
            dw1 = _matmul(_transpose(item["ff_in"]), dff_pre)
            _add_inplace(self.grads[prefix + "w1"], dw1)
            dff_in = _matmul(dff_pre, _transpose(self.params[prefix + "w1"]))
            dhidden_after_attn = self._layer_norm_backward(dff_in, item["ln2"])
            for t in range(length):
                for d in range(d_model):
                    dhidden_after_attn[t][d] += dhidden[t][d]

            dprojected = [row[:] for row in dhidden_after_attn]
            dwo = _matmul(_transpose(item["attended"]), dprojected)
            _add_inplace(self.grads[prefix + "wo"], dwo)
            dattended = _matmul(dprojected, _transpose(self.params[prefix + "wo"]))

            dquery = _zeros(length, d_model)
            dkey = _zeros(length, d_model)
            dvalue = _zeros(length, d_model)
            for head in range(self.config.n_heads):
                start = head * head_dim
                for t in range(length):
                    weights = item["attn"][head][t]["weights"]
                    dweights = [0.0 for _ in weights]
                    for s in range(t + 1):
                        for k in range(head_dim):
                            dvalue[s][start + k] += weights[s] * dattended[t][start + k]
                            dweights[s] += dattended[t][start + k] * item["value"][s][start + k]
                    dot = sum(dweights[s] * weights[s] for s in range(t + 1))
                    dscores = [weights[s] * (dweights[s] - dot) for s in range(t + 1)]
                    for s in range(t + 1):
                        for k in range(head_dim):
                            dquery[t][start + k] += dscores[s] * item["key"][s][start + k] * scale
                            dkey[s][start + k] += dscores[s] * item["query"][t][start + k] * scale

            for name, dout in (("wq", dquery), ("wk", dkey), ("wv", dvalue)):
                _add_inplace(self.grads[prefix + name], _matmul(_transpose(item["normed"]), dout))
            dnormed = _zeros(length, d_model)
            for dout, weight_name in ((dquery, "wq"), (dkey, "wk"), (dvalue, "wv")):
                contrib = _matmul(dout, _transpose(self.params[prefix + weight_name]))
                _add_inplace(dnormed, contrib)
            dhidden = self._layer_norm_backward(dnormed, item["ln1"])
            for t in range(length):
                for d in range(d_model):
                    dhidden[t][d] += dhidden_after_attn[t][d]

        tokens_in = cache["tokens"]
        for t, token in enumerate(tokens_in):
            for d in range(d_model):
                self.grads["tok"][token][d] += dhidden[t][d]
                self.grads["pos"][t][d] += dhidden[t][d]
        return loss

    def parameter_count(self) -> int:
        return sum(len(matrix) * len(matrix[0]) for matrix in self.params.values())


class Adam:
    def __init__(self, model: TinyDecoderLM, lr: float = 0.05, beta1: float = 0.9, beta2: float = 0.999, eps: float = 1e-8) -> None:
        self.model = model
        self.lr = lr
        self.beta1 = beta1
        self.beta2 = beta2
        self.eps = eps
        self.step_count = 0
        self.m = {name: _zeros(len(value), len(value[0])) for name, value in model.params.items()}
        self.v = {name: _zeros(len(value), len(value[0])) for name, value in model.params.items()}

    def step(self) -> None:
        self.step_count += 1
        bias1 = 1.0 - self.beta1 ** self.step_count
        bias2 = 1.0 - self.beta2 ** self.step_count
        for name, param in self.model.params.items():
            grad = self.model.grads[name]
            moment = self.m[name]
            velocity = self.v[name]
            for i, row in enumerate(param):
                for j, _ in enumerate(row):
                    g = grad[i][j]
                    moment[i][j] = self.beta1 * moment[i][j] + (1.0 - self.beta1) * g
                    velocity[i][j] = self.beta2 * velocity[i][j] + (1.0 - self.beta2) * g * g
                    mhat = moment[i][j] / bias1
                    vhat = velocity[i][j] / bias2
                    param[i][j] -= self.lr * mhat / (math.sqrt(vhat) + self.eps)
