import AVFoundation
import ExpoModulesCore

public class StudioAudioRouteModule: Module {
  private var observer: NSObjectProtocol?
  private var player: AVAudioPlayerNode?
  private var queuedBuffers = 0
  private var monitorFormat: AVAudioFormat?
  private var engine: AVAudioEngine?

  public func definition() -> ModuleDefinition {
    Name("StudioAudioRoute")
    Events("onAudioRouteChanged")
    AsyncFunction("getOutput") { self.output() }
    AsyncFunction("setMonitoring") { (enabled: Bool) -> Bool in
      if enabled { self.startMonitoring() } else { self.stopMonitoring() }
      return self.engine?.isRunning ?? false
    }.runOnQueue(.main)
    AsyncFunction("beginPcmMonitor") { (rate: Int) -> Bool in
      self.stopMonitoring()
      guard ["wired", "usb"].contains(self.output()),
            let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1) else { return false }
      let engine = AVAudioEngine()
      let player = AVAudioPlayerNode()
      engine.attach(player)
      engine.connect(player, to: engine.mainMixerNode, format: format)
      try engine.start()
      player.play()
      self.engine = engine
      self.player = player
      self.monitorFormat = format
      return true
    }.runOnQueue(.main)
    AsyncFunction("writeMonitorPcm") { (data: Data) -> Bool in
      guard let player = self.player, let format = self.monitorFormat,
            ["wired", "usb"].contains(self.output()) else { self.stopMonitoring(); return false }
      if self.queuedBuffers >= 3 { return true }
      let frames = AVAudioFrameCount(data.count / 2)
      guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
            let channel = buffer.floatChannelData?[0] else { return false }
      buffer.frameLength = frames
      data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
        for i in 0..<Int(frames) {
          let word = UInt16(bytes[2*i]) | (UInt16(bytes[2*i+1]) << 8)
          channel[i] = Float(Int16(bitPattern: word)) / 32768
        }
      }
      self.queuedBuffers += 1
      player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self, weak player] _ in
        DispatchQueue.main.async {
          guard let self, let player, self.player === player else { return }
          self.queuedBuffers = max(0, self.queuedBuffers - 1)
        }
      }
      return true
    }.runOnQueue(.main)
    AsyncFunction("endPcmMonitor") { self.stopMonitoring() }.runOnQueue(.main)
    AsyncFunction("decodeToWav") { (inputUri: String, outputUri: String) in
      try self.decodeToWav(inputUrl: self.fileUrl(inputUri), outputUrl: self.fileUrl(outputUri))
    }
    AsyncFunction("encodeM4a") { (wavUri: String, m4aUri: String, bitrate: Int) in
      try self.encodeM4a(wavUrl: self.fileUrl(wavUri), m4aUrl: self.fileUrl(m4aUri), bitrate: bitrate)
    }
    AsyncFunction("muxVideoWithAudio") { (videoUri: String, wavUri: String, outputUri: String, trimSec: Double, offsetMs: Double) in
      try self.muxVideoWithAudio(
        videoUrl: self.fileUrl(videoUri),
        wavUrl: self.fileUrl(wavUri),
        outputUrl: self.fileUrl(outputUri),
        trimSec: trimSec,
        offsetMs: offsetMs
      )
    }
    OnStartObserving {
      guard self.observer == nil else { return }
      self.observer = NotificationCenter.default.addObserver(
        forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
      ) { [weak self] _ in
        guard let self else { return }
        let route = self.output()
        if route != "wired" && route != "usb" { self.stopMonitoring() }
        self.sendEvent("onAudioRouteChanged", ["output": route])
      }
    }
    OnStopObserving { self.stopObserving() }
    OnDestroy {
      self.stopMonitoring()
      self.stopObserving()
    }
  }

  private func fileUrl(_ uri: String) -> URL {
    URL(string: uri) ?? URL(fileURLWithPath: uri)
  }

  private func stopObserving() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
  }

  private func output() -> String {
    let ports = AVAudioSession.sharedInstance().currentRoute.outputs.map(\.portType)
    if ports.contains(.headphones) { return "wired" }
    if ports.contains(.usbAudio) { return "usb" }
    if ports.contains(where: { [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE].contains($0) }) { return "bluetooth" }
    return ports.isEmpty ? "unknown" : "other"
  }

  private func startMonitoring() {
    let route = output()
    guard route == "wired" || route == "usb" else { return }
    if engine?.isRunning == true { return }
    let audioEngine = AVAudioEngine()
    let input = audioEngine.inputNode
    let format = input.inputFormat(forBus: 0)
    audioEngine.connect(input, to: audioEngine.mainMixerNode, format: format)
    do {
      try audioEngine.start()
      engine = audioEngine
    } catch {
      engine = nil
    }
  }

  private func stopMonitoring() {
    queuedBuffers = 0
    player?.stop()
    player = nil
    monitorFormat = nil
    engine?.stop()
    engine = nil
  }

  private func checkCancelled(_ url: URL) throws {
    if FileManager.default.fileExists(atPath: url.path + ".cancel") {
      throw NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError)
    }
  }

  private func decodeToWav(inputUrl: URL, outputUrl: URL) throws {
    let source = try AVAudioFile(forReading: inputUrl)
    let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: source.processingFormat.sampleRate, channels: source.processingFormat.channelCount, interleaved: true)!
    let dest = try AVAudioFile(forWriting: outputUrl, settings: format.settings)
    let buffer = AVAudioPCMBuffer(pcmFormat: source.processingFormat, frameCapacity: 4096)!
    while source.framePosition < source.length {
      try checkCancelled(outputUrl)
      try source.read(into: buffer)
      if buffer.frameLength == 0 { break }
      try dest.write(from: buffer)
    }
  }

  private func encodeM4a(wavUrl: URL, m4aUrl: URL, bitrate: Int) throws {
    let source = try AVAudioFile(forReading: wavUrl)
    let format = source.processingFormat
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatMPEG4AAC,
      AVSampleRateKey: format.sampleRate,
      AVNumberOfChannelsKey: Int(format.channelCount),
      AVEncoderBitRateKey: bitrate
    ]
    let output = try AVAudioFile(forWriting: m4aUrl, settings: settings,
                                 commonFormat: format.commonFormat, interleaved: format.isInterleaved)
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 4096) else {
      throw NSError(domain: "StudioAudioRoute", code: -1)
    }
    while source.framePosition < source.length {
      try checkCancelled(m4aUrl)
      try source.read(into: buffer)
      guard buffer.frameLength > 0 else { break }
      try output.write(from: buffer)
    }
  }

  private func muxVideoWithAudio(videoUrl: URL, wavUrl: URL, outputUrl: URL, trimSec: Double, offsetMs: Double) throws {
    let comp = AVMutableComposition()
    let vAsset = AVURLAsset(url: videoUrl)
    let aAsset = AVURLAsset(url: wavUrl)
    if let vTrack = vAsset.tracks(withMediaType: .video).first,
       let compV = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) {
      let start = CMTime(seconds: max(0, trimSec), preferredTimescale: 600)
      let dur = CMTimeSubtract(vAsset.duration, start)
      try compV.insertTimeRange(CMTimeRange(start: start, duration: dur), of: vTrack, at: .zero)
      compV.preferredTransform = vTrack.preferredTransform
    }
    if let aTrack = aAsset.tracks(withMediaType: .audio).first,
       let compA = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
      let shift = offsetMs / 1000.0 - max(0, trimSec)
      let start = CMTime(seconds: max(0, -shift), preferredTimescale: 48000)
      let at = CMTime(seconds: max(0, shift), preferredTimescale: 48000)
      let length = CMTimeMinimum(CMTimeSubtract(aAsset.duration, start), CMTimeSubtract(comp.duration, at))
      if CMTimeCompare(length, .zero) > 0 {
        try compA.insertTimeRange(CMTimeRange(start: start, duration: length), of: aTrack, at: at)
      }
    }
    guard let exporter = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality) else {
      throw NSError(domain: "StudioAudioRoute", code: -2, userInfo: [NSLocalizedDescriptionKey: "Video mux unavailable"])
    }
    exporter.outputURL = outputUrl
    exporter.outputFileType = .mp4
    let sem = DispatchSemaphore(value: 0)
    exporter.exportAsynchronously { sem.signal() }
    while sem.wait(timeout: .now() + .milliseconds(100)) == .timedOut {
      if FileManager.default.fileExists(atPath: outputUrl.path + ".cancel") {
        exporter.cancelExport()
        sem.wait()
        try checkCancelled(outputUrl)
      }
    }
    if let err = exporter.error { throw err }
  }
}
