// Derived from sherpa-onnx at 142807252687d81b40d6315f23470a1512a00de3.
// SPDX-License-Identifier: Apache-2.0
package com.k2fsa.sherpa.onnx

data class FeatureConfig(
    var sampleRate: Int = 16000,
    var featureDim: Int = 80,
    var dither: Float = 0.0f,
)

fun getFeatureConfig(sampleRate: Int, featureDim: Int): FeatureConfig =
    FeatureConfig(sampleRate = sampleRate, featureDim = featureDim)
