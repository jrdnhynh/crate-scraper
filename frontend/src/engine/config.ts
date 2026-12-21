/** Where the browser engine finds its files. All are served by the site itself (see scripts/). */
const BASE = import.meta.env.BASE_URL

export const PYODIDE_VERSION = '314.0.8'
export const PYODIDE_URL = `${BASE}pyodide/${PYODIDE_VERSION}/`
export const PY_BUNDLE_URL = `${BASE}engine/crate-py.zip`
export const ORT_URL = `${BASE}ort/`
/** Stem splitting model (Demucs htdemucs as ONNX), split in parts to stay under GitHub's file size limit. */
export const MODEL_URL: string = import.meta.env.VITE_MODEL_URL || `${BASE}models/htdemucs-v1/`
export const MODEL_CACHE = 'crate-models-v1'

/** Shared with backend/app/pipeline.py */
export const PIPELINE_VERSION = 5
