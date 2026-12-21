"""Tiny stand-in for numba, so librosa runs in Pyodide (WebAssembly), where numba can't.

jit / njit / vectorize just return the plain Python function. guvectorize and stencil are
emulated with numpy. Hot loops that would be too slow as plain Python are swapped for
vectorized numpy versions in crate_compat.py.
"""
from __future__ import annotations

import re

import numpy as np

__version__ = "0.0-stub"


def _decorator(*args, **kwargs):
    if len(args) == 1 and callable(args[0]) and not kwargs:
        return args[0]
    return lambda f: f


jit = njit = generated_jit = _decorator


def vectorize(*args, **kwargs):
    """Acts like a numpy ufunc: the body already works on whole arrays; an extra
    positional argument (or out=) receives the result."""

    def wrap(f):
        import inspect

        n = len(inspect.signature(f).parameters)

        def call(*a, out=None, **kw):
            if len(a) > n:
                a, out = a[:n], a[n]
            res = f(*a, **kw)
            if out is not None:
                out[...] = res
                return out
            return res

        call.__name__ = f.__name__
        return call

    if len(args) == 1 and callable(args[0]) and not kwargs:
        return wrap(args[0])
    return wrap


_TYPES = {"float32": np.float32, "float64": np.float64, "int32": np.int32, "int64": np.int64,
          "boolean": np.bool_, "bool_": np.bool_, "complex64": np.complex64, "complex128": np.complex128}


def _parse_layout(layout: str):
    ins, outs = layout.replace(" ", "").split("->")
    split = lambda s: [tuple(x for x in g.split(",") if x) for g in re.findall(r"\(([^)]*)\)", s)]
    return split(ins), split(outs)


def guvectorize(sigs, layout=None, **kwargs):
    if layout is None and isinstance(sigs, str) and "->" in sigs:
        layout, sigs = sigs, None
    in_dims, out_dims = _parse_layout(layout)
    out_types = None
    if isinstance(sigs, (list, tuple)) and sigs:
        # e.g. "void(float32[:], float32[:], float32, int32[:], float32[:])"
        args = re.findall(r"([a-z]+\d*)(\[[^\]]*\])?", sigs[0].split("(", 1)[1])
        out_types = [_TYPES.get(a[0], np.float64) for a in args[len(in_dims):]]

    def wrap(func):
        n_in, n_out = len(in_dims), len(out_dims)

        def call(*args):
            ins = [np.asarray(a) for a in args[:n_in]]
            outs = list(args[n_in:n_in + n_out])
            # broadcast loop dims (everything before the core dims)
            loop_shapes = [a.shape[: a.ndim - len(d)] for a, d in zip(ins, in_dims)]
            loop = np.broadcast_shapes(*loop_shapes) if loop_shapes else ()
            sizes = {}
            for a, d in zip(ins, in_dims):
                for name, s in zip(d, a.shape[a.ndim - len(d):] if d else ()):
                    sizes[name] = s
            if not outs:
                for k, d in enumerate(out_dims):
                    if out_types:
                        dt = out_types[k]
                    else:
                        dt = np.result_type(*[a.dtype for a in ins if a.dtype.kind in "fc"] or [np.float64])
                    outs.append(np.zeros(loop + tuple(sizes[x] for x in d), dtype=dt))
            bins = [np.broadcast_to(a, loop + a.shape[a.ndim - len(d):]) for a, d in zip(ins, in_dims)]
            for idx in np.ndindex(*loop):
                call_args = []
                for a, d in zip(bins, in_dims):
                    sub = a[idx] if loop else a
                    call_args.append(sub.item() if not d else sub)
                out_views = []
                for o, d in zip(outs, out_dims):
                    v = o[idx] if loop else o
                    out_views.append(np.asarray(v).reshape(1) if not d else v)
                func(*call_args, *out_views)
                for o, d, v in zip(outs, out_dims, out_views):
                    if not d and loop:
                        o[idx] = v[0]
                    elif not d:
                        o[...] = v[0]
            if not args[n_in:]:
                return outs[0] if n_out == 1 else tuple(outs)
            return None
        call.__name__ = func.__name__
        call.py_func = func
        return call

    return wrap


class _Rel:
    """x[k] -> x shifted by k, for stencil kernels written with relative indexes."""

    def __init__(self, x):
        self.x = x
        self.lo = 0
        self.hi = 0

    def __getitem__(self, k):
        k = int(k)
        self.lo, self.hi = min(self.lo, k), max(self.hi, k)
        return np.roll(self.x, -k)


def stencil(func=None, **kwargs):
    def wrap(f):
        def call(x, *rest):
            x = np.asarray(x)
            r = _Rel(x)
            out = np.asarray(f(r, *rest))
            out = np.array(out, copy=True)
            if r.lo < 0:
                out[..., : -r.lo] = 0
            if r.hi > 0:
                out[..., x.shape[-1] - r.hi:] = 0
            return out
        return call
    return wrap(func) if callable(func) else wrap


def prange(*a):
    return range(*a)


class _Config:
    DISABLE_JIT = True


config = _Config()
