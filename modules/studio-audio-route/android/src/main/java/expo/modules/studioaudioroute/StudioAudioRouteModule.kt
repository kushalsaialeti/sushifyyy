package expo.modules.studioaudioroute

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.RandomAccessFile
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.concurrent.thread

class StudioAudioRouteModule : Module() {
  private var observedManager: AudioManager? = null
  @Volatile private var monitoringActive = false
  private var pcmTrack: AudioTrack? = null
  private var monitorThread: Thread? = null

  private val callback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = emitChange()
    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
      val route = output(observedManager)
      if (route != "wired" && route != "usb") { stopPcm(); stopMonitoringLoop() }
      emitChange()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("StudioAudioRoute")
    Events("onAudioRouteChanged")
    AsyncFunction("getOutput") { output(audioManager()) }
    AsyncFunction("setMonitoring") { enabled: Boolean ->
      if (enabled) startMonitoringLoop() else stopMonitoringLoop()
      monitoringActive
    }
    AsyncFunction("beginPcmMonitor") { rate: Int -> startPcm(rate) }
    AsyncFunction("writeMonitorPcm") { data: ByteArray -> writePcm(data) }
    AsyncFunction("endPcmMonitor") { stopPcm() }
    AsyncFunction("decodeToWav") { inputUri: String, outputUri: String ->
      decodeAudioToWav(resolvePath(inputUri), resolvePath(outputUri))
    }
    AsyncFunction("encodeM4a") { wavUri: String, m4aUri: String, bitrate: Int ->
      encodeWavToM4a(resolvePath(wavUri), resolvePath(m4aUri), bitrate)
    }
    AsyncFunction("muxVideoWithAudio") { videoUri: String, wavUri: String, outputUri: String, trimSec: Double, offsetMs: Double ->
      muxVideoAudio(resolvePath(videoUri), resolvePath(wavUri), resolvePath(outputUri), trimSec, offsetMs)
    }
    OnStartObserving {
      if (observedManager == null) {
        val manager = audioManager()
        manager?.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper()))
        observedManager = manager
      }
    }
    OnStopObserving { stopObserving() }
    OnDestroy {
      stopPcm()
      stopMonitoringLoop()
      stopObserving()
    }
  }

  private fun audioManager() = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  private fun resolvePath(uriString: String): String {
    val parsed = Uri.parse(uriString)
    return parsed.path ?: uriString.removePrefix("file://")
  }

  private fun stopObserving() {
    observedManager?.unregisterAudioDeviceCallback(callback)
    observedManager = null
  }

  private fun emitChange() {
    val manager = observedManager ?: return
    sendEvent("onAudioRouteChanged", mapOf("output" to output(manager)))
  }

  private fun output(manager: AudioManager?): String {
    // Some analog adapters expose the headset plug broadcast before the output device list changes.
    val plugged = appContext.reactContext?.registerReceiver(null, IntentFilter(Intent.ACTION_HEADSET_PLUG))
      ?.getIntExtra("state", 0) == 1
    val outputs = manager?.getDevices(AudioManager.GET_DEVICES_OUTPUTS)?.map { it.type } ?: return "unknown"
    return when {
      plugged || outputs.any { it == AudioDeviceInfo.TYPE_LINE_ANALOG || it == AudioDeviceInfo.TYPE_WIRED_HEADSET || it == AudioDeviceInfo.TYPE_WIRED_HEADPHONES } -> "wired"
      outputs.any { it == AudioDeviceInfo.TYPE_USB_HEADSET || it == AudioDeviceInfo.TYPE_USB_DEVICE || it == AudioDeviceInfo.TYPE_USB_ACCESSORY } -> "usb"
      outputs.any { it == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || it == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
        it == AudioDeviceInfo.TYPE_BLE_HEADSET || it == AudioDeviceInfo.TYPE_BLE_SPEAKER } -> "bluetooth"
      outputs.isEmpty() -> "unknown"
      else -> "other"
    }
  }

  private fun headphones(device: AudioDeviceInfo?) = when (device?.type) {
    AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_ACCESSORY -> true
    else -> false
  }

  @Synchronized private fun startPcm(rate: Int): Boolean {
    stopPcm()
    val device = audioManager()?.getDevices(AudioManager.GET_DEVICES_OUTPUTS)?.firstOrNull { headphones(it) } ?: return false
    val min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (min <= 0) return false
    val track = AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
      .setAudioFormat(AudioFormat.Builder().setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
      .setBufferSizeInBytes(maxOf(min, rate / 5)).setTransferMode(AudioTrack.MODE_STREAM).build()
    pcmTrack = track
    if (!track.setPreferredDevice(device)) { stopPcm(); return false }
    track.play()
    track.write(ByteArray(min), 0, min, AudioTrack.WRITE_NON_BLOCKING)
    return true
  }

  @Synchronized private fun writePcm(data: ByteArray): Boolean {
    val track = pcmTrack ?: return false
    if (!headphones(track.routedDevice)) { stopPcm(); return false }
    return track.write(data, 0, data.size, AudioTrack.WRITE_NON_BLOCKING) >= 0
  }

  @Synchronized private fun stopPcm() {
    pcmTrack?.let { track ->
      try { track.pause(); track.flush() } finally { track.release(); pcmTrack = null }
    }
  }

  @SuppressLint("MissingPermission")
  private fun startMonitoringLoop() {
    if (monitoringActive) return
    val route = output(audioManager())
    if (route != "wired" && route != "usb") return
    val sampleRate = 48000
    val minRec = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val minPlay = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minRec <= 0 || minPlay <= 0) return
    val bufferSize = maxOf(minRec, minPlay)
    val recorder = AudioRecord(MediaRecorder.AudioSource.MIC, sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufferSize)
    val track = AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
      .setAudioFormat(AudioFormat.Builder().setSampleRate(sampleRate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
      .setBufferSizeInBytes(bufferSize)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
    if (recorder.state != AudioRecord.STATE_INITIALIZED || track.state != AudioTrack.STATE_INITIALIZED) {
      recorder.release()
      track.release()
      return
    }
    monitoringActive = true
    monitorThread = thread(start = true, name = "StudioLiveMonitor") {
      val buf = ByteArray(bufferSize / 2)
      try {
        recorder.startRecording()
        track.play()
        while (monitoringActive) {
          val read = recorder.read(buf, 0, buf.size)
          if (read > 0) track.write(buf, 0, read)
        }
      } catch (_: Throwable) {
      } finally {
        monitoringActive = false
        try { recorder.stop() } catch (_: Throwable) {}
        try { track.stop() } catch (_: Throwable) {}
        recorder.release()
        track.release()
      }
    }
  }

  private fun stopMonitoringLoop() {
    monitoringActive = false
    monitorThread?.interrupt()
    monitorThread?.join(250)
    monitorThread = null
  }

  private fun checkCancelled(path: String) {
    if (File("$path.cancel").exists()) throw java.util.concurrent.CancellationException("Export cancelled")
  }

  private fun decodeAudioToWav(inputPath: String, outputPath: String) {
    val extractor = MediaExtractor()
    extractor.setDataSource(inputPath)
    var trackIndex = -1
    var inputFormat: MediaFormat? = null
    for (i in 0 until extractor.trackCount) {
      val fmt = extractor.getTrackFormat(i)
      val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
      if (mime.startsWith("audio/")) {
        trackIndex = i
        inputFormat = fmt
        break
      }
    }
    if (trackIndex < 0 || inputFormat == null) throw IllegalArgumentException("No audio track found")
    extractor.selectTrack(trackIndex)
    val mime = inputFormat.getString(MediaFormat.KEY_MIME)!!
    val codec = MediaCodec.createDecoderByType(mime)
    codec.configure(inputFormat, null, null, 0)
    codec.start()

    var sampleRate = inputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
    var channels = inputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
    val destination = RandomAccessFile(outputPath, "rw")
    destination.setLength(0)
    destination.seek(44)
    var totalBytes = 0
    val info = MediaCodec.BufferInfo()
    var inputDone = false
    var outputDone = false

    try {
      while (!outputDone) {
        checkCancelled(outputPath)
        if (!inputDone) {
          val idx = codec.dequeueInputBuffer(10000)
          if (idx >= 0) {
            val buf = codec.getInputBuffer(idx)!!
            val sampleSize = extractor.readSampleData(buf, 0)
            if (sampleSize < 0) {
              codec.queueInputBuffer(idx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              codec.queueInputBuffer(idx, 0, sampleSize, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val outIdx = codec.dequeueOutputBuffer(info, 10000)
        if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          val outFmt = codec.outputFormat
          if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) sampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
          if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) channels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
        } else if (outIdx >= 0) {
          val outBuf = codec.getOutputBuffer(outIdx)!!
          if (info.size > 0) {
            outBuf.position(info.offset)
            val bytes = ByteArray(info.size)
            outBuf.get(bytes)
            require(info.size <= Int.MAX_VALUE - 44 - totalBytes) { "Decoded track exceeds the WAV file limit" }
            destination.write(bytes)
            totalBytes += bytes.size
          }
          codec.releaseOutputBuffer(outIdx, false)
          if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true
        }
      }
      destination.seek(0)
      destination.write(buildWavHeader(totalBytes, sampleRate, channels, 16))
    } finally {
      destination.close()
      codec.stop()
      codec.release()
      extractor.release()
    }
  }

  private fun encodeWavToM4a(wavPath: String, m4aPath: String, bitrate: Int, cancelPath: String = m4aPath) {
    RandomAccessFile(wavPath, "r").use { input ->
      encodePcm(input, m4aPath, bitrate, cancelPath)
    }
  }

  private fun encodePcm(input: RandomAccessFile, m4aPath: String, bitrate: Int, cancelPath: String) {
    val headerBytes = ByteArray(44)
    input.readFully(headerBytes)
    val header = ByteBuffer.wrap(headerBytes).order(ByteOrder.LITTLE_ENDIAN)
    val channels = header.getShort(22).toInt()
    val sampleRate = header.getInt(24)
    val bits = header.getShort(34).toInt()
    require(channels in 1..2 && bits in listOf(16, 24) && sampleRate > 0)
    val sampleBytes = bits / 8
    val frameBytes = channels * sampleBytes
    var remaining = header.getInt(40).toLong() and 0xffffffffL
    require(remaining > 0 && remaining <= input.length() - 44 && remaining % frameBytes == 0L)
    val chunk = ByteArray(24576)

    val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, channels).apply {
      setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
      setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
      setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
    }
    val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
    encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    encoder.start()
    val muxer = MediaMuxer(m4aPath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    var audioTrack = -1
    var muxerStarted = false
    var framesSent = 0L
    val bytesPerFrame = channels * 2
    val info = MediaCodec.BufferInfo()
    var inputDone = false
    var outputDone = false

    try {
      while (!outputDone) {
        checkCancelled(cancelPath)
        if (!inputDone) {
          val idx = encoder.dequeueInputBuffer(10000)
          if (idx >= 0) {
            val buf = encoder.getInputBuffer(idx)!!
            buf.clear()
            val ptsUs = framesSent * 1_000_000L / sampleRate
            if (remaining == 0L) {
              encoder.queueInputBuffer(idx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              val frames = minOf(buf.capacity() / bytesPerFrame, chunk.size / frameBytes,
                (remaining / frameBytes).coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
              require(frames > 0)
              val count = frames * frameBytes
              input.readFully(chunk, 0, count)
              if (bits == 24) {
                for (i in 0 until frames * channels) {
                  chunk[2 * i] = chunk[3 * i + 1]
                  chunk[2 * i + 1] = chunk[3 * i + 2]
                }
              }
              val encodedInput = frames * bytesPerFrame
              buf.put(chunk, 0, encodedInput)
              encoder.queueInputBuffer(idx, 0, encodedInput, ptsUs, 0)
              remaining -= count
              framesSent += frames
            }
          }
        }
        val outIdx = encoder.dequeueOutputBuffer(info, 10000)
        if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          audioTrack = muxer.addTrack(encoder.outputFormat)
          muxer.start()
          muxerStarted = true
        } else if (outIdx >= 0) {
          val outBuf = encoder.getOutputBuffer(outIdx)!!
          if ((info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && info.size > 0 && muxerStarted) {
            outBuf.position(info.offset)
            outBuf.limit(info.offset + info.size)
            muxer.writeSampleData(audioTrack, outBuf, info)
          }
          encoder.releaseOutputBuffer(outIdx, false)
          if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true
        }
      }
    } finally {
      encoder.stop()
      encoder.release()
      if (muxerStarted) muxer.stop()
      muxer.release()
    }
  }

  private fun muxVideoAudio(videoPath: String, wavPath: String, outputPath: String, trimSec: Double, offsetMs: Double) {
    val tempM4a = File.createTempFile("sushify_mix_", ".m4a", appContext.reactContext?.cacheDir)
    try {
      encodeWavToM4a(wavPath, tempM4a.absolutePath, 256000, outputPath)
      val videoExt = MediaExtractor().apply { setDataSource(videoPath) }
      val audioExt = MediaExtractor().apply { setDataSource(tempM4a.absolutePath) }
      val muxer = MediaMuxer(outputPath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      try {
        var vSrcTrack = -1
        var vDstTrack = -1
        for (i in 0 until videoExt.trackCount) {
          val fmt = videoExt.getTrackFormat(i)
          if ((fmt.getString(MediaFormat.KEY_MIME) ?: "").startsWith("video/")) {
            if (fmt.containsKey(MediaFormat.KEY_ROTATION)) muxer.setOrientationHint(fmt.getInteger(MediaFormat.KEY_ROTATION))
            vSrcTrack = i
            vDstTrack = muxer.addTrack(fmt)
            break
          }
        }
        var aSrcTrack = -1
        var aDstTrack = -1
        for (i in 0 until audioExt.trackCount) {
          val fmt = audioExt.getTrackFormat(i)
          if ((fmt.getString(MediaFormat.KEY_MIME) ?: "").startsWith("audio/")) {
            aSrcTrack = i
            aDstTrack = muxer.addTrack(fmt)
            break
          }
        }
        require(vSrcTrack >= 0 && aSrcTrack >= 0) { "The movie or mix is missing a media track" }
        muxer.start()
        val buf = ByteBuffer.allocate(1024 * 1024)
        val info = MediaCodec.BufferInfo()
        val trimUs = (trimSec * 1_000_000L).toLong().coerceAtLeast(0L)
        var videoStartUs = 0L
        var lastVideoUs = 0L
        if (vSrcTrack >= 0) {
          videoExt.selectTrack(vSrcTrack)
          if (trimUs > 0) videoExt.seekTo(trimUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
          videoStartUs = videoExt.sampleTime.coerceAtLeast(0L)
          while (true) {
            checkCancelled(outputPath)
            val size = videoExt.readSampleData(buf, 0)
            if (size < 0) break
            lastVideoUs = maxOf(lastVideoUs, videoExt.sampleTime - videoStartUs)
            info.set(0, size, (videoExt.sampleTime - videoStartUs).coerceAtLeast(0L), videoExt.sampleFlags)
            muxer.writeSampleData(vDstTrack, buf, info)
            videoExt.advance()
          }
        }
        if (aSrcTrack >= 0) {
          audioExt.selectTrack(aSrcTrack)
          val offsetUs = (offsetMs * 1000L).toLong()
          while (true) {
            checkCancelled(outputPath)
            val size = audioExt.readSampleData(buf, 0)
            if (size < 0) break
            val pts = audioExt.sampleTime + offsetUs - videoStartUs
            if (pts > lastVideoUs) break
            if (pts >= 0L) {
              info.set(0, size, pts, audioExt.sampleFlags)
              muxer.writeSampleData(aDstTrack, buf, info)
            }
            audioExt.advance()
          }
        }
        muxer.stop()
      } finally {
        try { muxer.release() } finally { videoExt.release(); audioExt.release() }
      }
    } finally {
      tempM4a.delete()
    }
  }

  private fun buildWavHeader(dataLen: Int, rate: Int, channels: Int, bits: Int): ByteArray {
    val byteRate = rate * channels * bits / 8
    val blockAlign = channels * bits / 8
    return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
      put("RIFF".toByteArray())
      putInt(36 + dataLen)
      put("WAVEfmt ".toByteArray())
      putInt(16)
      putShort(1)
      putShort(channels.toShort())
      putInt(rate)
      putInt(byteRate)
      putShort(blockAlign.toShort())
      putShort(bits.toShort())
      put("data".toByteArray())
      putInt(dataLen)
    }.array()
  }
}
