// The KTX2 transcoder's script (inlined as text, run inside each asset worker) and wasm URL,
// imported on demand so neither is fetched until a KTX2 file is.

export { default as basisScript } from './basis/basis_transcoder.js?raw';
export { default as basisWasmUrl } from './basis/basis_transcoder.wasm?url';
