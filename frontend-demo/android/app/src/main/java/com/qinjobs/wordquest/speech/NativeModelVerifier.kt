package com.qinjobs.wordquest.speech

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

class NativeModelVerifier(
    private val context: Context,
) {
    fun verify() {
        val marker = markerValue()
        val preferences = context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
        if (preferences.getString(VERIFIED_MARKER_KEY, null) == marker) return

        val manifest = readManifest()
        validateManifest(manifest)
        MODEL_FILES.forEach { artifact -> verifyAsset(artifact) }
        preferences.edit().putString(VERIFIED_MARKER_KEY, marker).commit()
    }

    fun invalidate() {
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(VERIFIED_MARKER_KEY)
            .commit()
    }

    private fun readManifest(): JSONObject = try {
        context.assets.open(MANIFEST_PATH).bufferedReader(Charsets.UTF_8).use { reader ->
            JSONObject(reader.readText())
        }
    } catch (error: Throwable) {
        throw ModelIntegrityException("Cannot read the packaged ASR model manifest", error)
    }

    private fun validateManifest(manifest: JSONObject) {
        if (
            manifest.optString("runtimeVersion") != RUNTIME_VERSION
            || manifest.optString("modelId") != MODEL_ID
            || manifest.optInt("sampleRate") != SAMPLE_RATE_HZ
        ) {
            throw ModelIntegrityException("The packaged ASR model manifest does not match the pinned model")
        }
        val fileEntries = manifest.optJSONArray("files")
            ?: throw ModelIntegrityException("The packaged ASR model manifest is missing files")
        MODEL_FILES.forEach { expected ->
            val entry = findFileEntry(fileEntries, expected.name)
                ?: throw ModelIntegrityException("The packaged ASR model manifest is missing ${expected.name}")
            if (entry.optLong("sizeBytes") != expected.sizeBytes || entry.optString("sha256") != expected.sha256) {
                throw ModelIntegrityException("The packaged ASR model manifest does not match ${expected.name}")
            }
        }
    }

    private fun findFileEntry(entries: JSONArray, name: String): JSONObject? {
        for (index in 0 until entries.length()) {
            val entry = entries.optJSONObject(index) ?: continue
            if (entry.optString("name") == name) return entry
        }
        return null
    }

    private fun verifyAsset(artifact: ModelArtifact) {
        val digest = MessageDigest.getInstance("SHA-256")
        var sizeBytes = 0L
        try {
            context.assets.open("$MODEL_DIRECTORY/${artifact.name}").use { input ->
                val buffer = ByteArray(HASH_BUFFER_SIZE)
                while (true) {
                    val count = input.read(buffer)
                    if (count == -1) break
                    digest.update(buffer, 0, count)
                    sizeBytes += count
                }
            }
        } catch (error: Throwable) {
            throw ModelIntegrityException("Cannot read packaged ASR asset ${artifact.name}", error)
        }
        val actualSha256 = digest.digest().joinToString(separator = "") { byte ->
            "%02x".format(byte.toInt() and 0xff)
        }
        if (sizeBytes != artifact.sizeBytes || actualSha256 != artifact.sha256) {
            throw ModelIntegrityException("ASR asset ${artifact.name} failed integrity verification")
        }
    }

    private fun markerValue(): String {
        val packageInfo = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.PackageInfoFlags.of(0),
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
        } catch (error: PackageManager.NameNotFoundException) {
            throw ModelIntegrityException("Cannot read app version for ASR verification", error)
        }
        val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            packageInfo.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            packageInfo.versionCode.toLong()
        }
        return "$versionCode:${packageInfo.lastUpdateTime}:$RUNTIME_VERSION:$MODEL_ID"
    }

    private data class ModelArtifact(
        val name: String,
        val sizeBytes: Long,
        val sha256: String,
    )

    private companion object {
        const val PREFERENCES_NAME = "word-quest-asr"
        const val VERIFIED_MARKER_KEY = "verified-model"
        const val MANIFEST_PATH = "asr/model/model-manifest.json"
        const val MODEL_DIRECTORY = "asr/model"
        const val RUNTIME_VERSION = "1.13.4"
        const val MODEL_ID = "streaming-zipformer-zh-14m-int8-2023-02-23"
        const val SAMPLE_RATE_HZ = 16_000
        const val HASH_BUFFER_SIZE = 64 * 1024
        val MODEL_FILES = listOf(
            ModelArtifact("encoder.onnx", 21_621_684, "1c556ea57cec304e55ec4b72e52c1cc098bb01476ed7d90f3de939fe126487b1"),
            ModelArtifact("decoder.onnx", 1_888_682, "22f123bb8cba9b38974b3df18a3f45e7081f4985ebb2e075d9f21f618c468bbf"),
            ModelArtifact("joiner.onnx", 1_795_562, "a7cf9d82757bdcf786059454495a9ca95e4bd7347f72473fc08d794475c36169"),
            ModelArtifact("tokens.txt", 48_697, "8b294db9045b6e5f94647f4c1eec1af4da143a75053c399611444b378ff966ac"),
        )
    }
}

class ModelIntegrityException(message: String, cause: Throwable? = null) : IllegalStateException(message, cause)
