"""Speed-ups for librosa when numba is the stub (Pyodide). Import before using librosa."""
from __future__ import annotations

import numpy as np


def _viterbi(log_prob, log_trans, log_p_init, log_trans_threshold):
    """Same result as librosa.sequence._viterbi, vectorized over states.

    pYIN's transition matrix is mostly impossible moves (-inf), so for each state only its
    possible predecessors are compared, which is far faster than the full matrix."""
    n_steps, n_states = log_prob.shape
    lt = np.array(log_trans, dtype=np.float64, copy=True)
    if np.isfinite(log_trans_threshold):
        lt[lt < log_trans_threshold] = -np.inf
    valid = np.isfinite(lt)  # [k, j]
    deg = valid.sum(0)
    state = np.zeros(n_steps, dtype=np.int32)
    ptr = np.zeros((n_steps, n_states), dtype=np.int32)
    value = log_prob[0] + log_p_init
    cols = np.arange(n_states)
    if deg.max() * 3 < n_states:
        # pred[j, m] = m-th possible predecessor of j (ascending, like the original loop); padded with
        # its first one at -inf cost so it never wins.
        width = int(deg.max())
        pred = np.zeros((n_states, width), dtype=np.int64)
        cost = np.full((n_states, width), -np.inf)
        for j in range(n_states):
            ks = np.flatnonzero(valid[:, j])
            if ks.size == 0:
                ks = np.arange(n_states)
            pred[j, : ks.size] = ks
            pred[j, ks.size:] = ks[0]
            cost[j, : ks.size] = lt[ks, j]
        rows = np.arange(n_states)
        for t in range(1, n_steps):
            cand = value[pred] + cost  # [j, m]
            best = np.argmax(cand, axis=1)
            ptr[t] = pred[rows, best]
            value = log_prob[t] + cand[rows, best]
    else:
        for t in range(1, n_steps):
            cand = value[:, None] + lt  # [k, j]
            best = np.argmax(cand, axis=0)
            ptr[t] = best
            value = log_prob[t] + cand[best, cols]
    state[-1] = np.argmax(value)
    for t in range(n_steps - 2, -1, -1):
        state[t] = ptr[t + 1, state[t + 1]]
    return state, value[None, state[-1]]


def _memo_filters(original):
    """librosa rebuilds the same constant-Q filter bank on every chroma_cqt call; keep them."""
    store = {}

    def key(v):
        if isinstance(v, np.ndarray):
            return (v.dtype.str, v.shape, v.tobytes())
        if isinstance(v, (list, tuple)):
            return tuple(key(x) for x in v)
        return v if isinstance(v, (int, float, str, bool, type(None), type)) else repr(v)

    def wrapper(*args, **kwargs):
        k = (tuple(key(a) for a in args), tuple(sorted((n, key(v)) for n, v in kwargs.items())))
        hit = store.get(k)
        if hit is None:
            if len(store) > 64:
                store.clear()
            hit = store[k] = original(*args, **kwargs)
        basis, n_fft, lengths = hit
        return basis.copy(), n_fft, np.array(lengths, copy=True)

    return wrapper


def _overlap_add(y, ytmp, hop_length):
    n_fft = ytmp.shape[-2]
    total = y.shape[-1]
    for frame in range(ytmp.shape[-1]):
        sample = frame * hop_length
        n = min(n_fft, total - sample)
        if n <= 0:
            break
        y[..., sample: sample + n] += ytmp[..., :n, frame]


def _frame(x, *, frame_length, hop_length, axis=-1, writeable=False, subok=False):
    """librosa.util.frame without the intermediate hop-1 view, whose nominal size overflows
    32-bit WebAssembly for songs longer than a few seconds. Same output."""
    from numpy.lib.stride_tricks import as_strided

    from librosa.exceptions import ParameterShapeError as ParameterError

    x = np.asarray(x) if not subok else np.asanyarray(x)
    if x.shape[axis] < frame_length:
        raise ParameterError(f"Input is too short (n={x.shape[axis]:d}) for frame_length={frame_length:d}")
    if hop_length < 1:
        raise ParameterError(f"Invalid hop_length: {hop_length:d}")
    ax = axis % x.ndim
    n_frames = 1 + (x.shape[ax] - frame_length) // hop_length
    shape = list(x.shape)
    strides = list(x.strides)
    shape[ax] = n_frames
    strides[ax] = x.strides[ax] * hop_length
    out_shape = (*shape, frame_length)
    out_strides = (*strides, x.strides[ax])
    xw = as_strided(x, strides=out_strides, shape=out_shape, subok=subok, writeable=writeable)
    target = axis - 1 if axis < 0 else axis + 1
    return np.moveaxis(xw, -1, target)


def install() -> None:
    import numba

    if getattr(numba, "__version__", "") != "0.0-stub":
        return  # real numba: nothing to patch
    from librosa import sequence

    sequence._viterbi = _viterbi
    from librosa.core import spectrum

    setattr(spectrum, "__overlap_add", _overlap_add)
    from librosa import util
    from librosa.util import utils

    util.frame = _frame
    utils.frame = _frame
    from librosa.core import constantq

    setattr(constantq, "__vqt_filter_fft", _memo_filters(getattr(constantq, "__vqt_filter_fft")))
