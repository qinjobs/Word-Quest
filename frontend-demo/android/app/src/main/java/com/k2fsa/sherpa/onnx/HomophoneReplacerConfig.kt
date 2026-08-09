// Derived from sherpa-onnx at 142807252687d81b40d6315f23470a1512a00de3.
// SPDX-License-Identifier: Apache-2.0
package com.k2fsa.sherpa.onnx

data class HomophoneReplacerConfig(
    var dictDir: String = "",
    var lexicon: String = "",
    var ruleFsts: String = "",
)
