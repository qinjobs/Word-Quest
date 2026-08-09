package com.qinjobs.wordquest.speech

import android.content.Context
import com.k2fsa.sherpa.onnx.EndpointConfig
import com.k2fsa.sherpa.onnx.EndpointRule
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import com.k2fsa.sherpa.onnx.getFeatureConfig

class SherpaRecognizerProvider(
    private val context: Context,
    private val verifier: NativeModelVerifier = NativeModelVerifier(context),
) : AutoCloseable {
    private val lock = Any()
    private var recognizer: OnlineRecognizer? = null

    fun prepare() {
        synchronized(lock) { recognizer() }
    }

    fun createDecoder(): StreamingDecoder = synchronized(lock) {
        SherpaStreamingDecoder(recognizer(), recognizer().createStream())
    }

    override fun close() {
        synchronized(lock) {
            recognizer?.release()
            recognizer = null
        }
    }

    private fun recognizer(): OnlineRecognizer {
        recognizer?.let { return it }
        verifier.verify()
        return try {
            OnlineRecognizer(assetManager = context.assets, config = recognizerConfig()).also { recognizer = it }
        } catch (error: Throwable) {
            verifier.invalidate()
            verifier.verify()
            try {
                OnlineRecognizer(assetManager = context.assets, config = recognizerConfig()).also { recognizer = it }
            } catch (retryError: Throwable) {
                throw SpeechEngineInitializationException("Cannot initialize sherpa-onnx", retryError)
            }
        }
    }

    private fun recognizerConfig(): OnlineRecognizerConfig = OnlineRecognizerConfig(
        featConfig = getFeatureConfig(sampleRate = SAMPLE_RATE_HZ, featureDim = 80),
        modelConfig = OnlineModelConfig(
            transducer = OnlineTransducerModelConfig(
                encoder = "$MODEL_DIRECTORY/encoder.onnx",
                decoder = "$MODEL_DIRECTORY/decoder.onnx",
                joiner = "$MODEL_DIRECTORY/joiner.onnx",
            ),
            tokens = "$MODEL_DIRECTORY/tokens.txt",
            numThreads = if (SUPPORTED_64_BIT_ABIS.any { it == BuildInfo.primaryAbi() }) 2 else 1,
            modelType = "zipformer",
        ),
        endpointConfig = EndpointConfig(
            rule1 = EndpointRule(false, 0.8f, 0.0f),
            rule2 = EndpointRule(true, 0.8f, 0.0f),
            rule3 = EndpointRule(false, 0.0f, 5.0f),
        ),
        enableEndpoint = true,
        decodingMethod = "greedy_search",
    )

    private companion object {
        const val SAMPLE_RATE_HZ = 16_000
        const val MODEL_DIRECTORY = "asr/model"
        val SUPPORTED_64_BIT_ABIS = setOf("arm64-v8a", "x86_64")
    }
}

private class SherpaStreamingDecoder(
    private val recognizer: OnlineRecognizer,
    private val stream: OnlineStream,
) : StreamingDecoder {
    private var closed = false

    override fun acceptWaveform(samples: FloatArray) {
        check(!closed) { "Streaming decoder has been closed" }
        stream.acceptWaveform(samples, SAMPLE_RATE_HZ)
    }

    override fun decode() {
        check(!closed) { "Streaming decoder has been closed" }
        while (recognizer.isReady(stream)) recognizer.decode(stream)
    }

    override fun text(): String {
        check(!closed) { "Streaming decoder has been closed" }
        return recognizer.getResult(stream).text
    }

    override fun isEndpoint(): Boolean {
        check(!closed) { "Streaming decoder has been closed" }
        return recognizer.isEndpoint(stream)
    }

    override fun reset() {
        check(!closed) { "Streaming decoder has been closed" }
        recognizer.reset(stream)
    }

    override fun close() {
        if (closed) return
        closed = true
        stream.release()
    }

    private companion object {
        const val SAMPLE_RATE_HZ = 16_000
    }
}

private object BuildInfo {
    fun primaryAbi(): String = android.os.Build.SUPPORTED_ABIS.firstOrNull().orEmpty()
}

class SpeechEngineInitializationException(message: String, cause: Throwable? = null) : IllegalStateException(message, cause)
