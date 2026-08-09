# sherpa-onnx attribution

Word Quest vendors the Android online-ASR Kotlin binding surface derived from
[`k2-fsa/sherpa-onnx`](https://github.com/k2-fsa/sherpa-onnx), commit
`142807252687d81b40d6315f23470a1512a00de3`, under Apache-2.0.

The following source blobs are the pinned upstream provenance:

- `FeatureConfig.kt`: `2d2eba4543d8a90ac1a04ece4b371bd4f9bc1579`
- `HomophoneReplacerConfig.kt`: `8baa3ffafc803cdd15576cb267e32bd803739a66`
- `OnlineRecognizer.kt`: `4dbde0480049e947ddc5e271deb5d85d8866eb03`
- `OnlineStream.kt`: `ace8623f5c27e21c5db5ee33f10003ca722988ed`
- `QnnConfig.kt`: `ea7aa5119c1f0d9737e802c1b73098c3403779fc`

`OnlineRecognizer.kt` removes only upstream demonstration model-selection helpers;
the data classes and JNI declarations used by the v1.13.4 runtime are preserved.
The model is `streaming-zipformer-zh-14M-2023-02-23`, also Apache-2.0.

The native runtime archive is expected to be
`sherpa-onnx-v1.13.4-android.tar.bz2` with SHA-256
`7983fc3de23f6e64148f2fb05fa94a2efaa8c0516cc1573383dc5c7d4d2a43b0`.
