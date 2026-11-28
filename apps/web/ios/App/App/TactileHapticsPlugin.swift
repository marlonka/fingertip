import Foundation
import Capacitor
import CoreHaptics

@objc(TactileHapticsPlugin)
public final class TactileHapticsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TactileHapticsPlugin"
    public let jsName = "TactileHaptics"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "edgeTick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "surfaceTexture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "heartbeat", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hazardPulse", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
    ]

    private let allowedMaterials: Set<String> = [
        "smooth",
        "paper",
        "metal",
        "organic",
        "water",
        "wood",
        "stone",
        "hazard",
        "string",
    ]

    private let hapticsQueue = DispatchQueue(
        label: "app.fingertip.mobile.haptics",
        qos: .userInteractive
    )
    private var engine: CHHapticEngine?
    private var engineNeedsStart = true
    private var activePlayers: [CHHapticPatternPlayer] = []

    override public func load() {
        super.load()
        hapticsQueue.async { [weak self] in
            _ = self?.ensureEngineLocked()
        }
    }

    deinit {
        engine?.stop(completionHandler: nil)
    }

    private func clampUnit(_ value: Double?, fallback: Float) -> Float {
        guard let value = value, value.isFinite else {
            return fallback
        }
        return Float(min(1.0, max(0.0, value)))
    }

    private func clampDurationSeconds(_ value: Int?, fallbackMs: Int) -> TimeInterval {
        let clampedMs = min(250, max(1, value ?? fallbackMs))
        return TimeInterval(clampedMs) / 1000.0
    }

    private func clampBpm(_ value: Int?, fallback: Int) -> Int {
        return min(220, max(40, value ?? fallback))
    }

    private func sanitizeMaterial(_ raw: String?) -> String {
        guard let raw = raw, allowedMaterials.contains(raw) else {
            return "smooth"
        }
        return raw
    }

    private func ensureEngineLocked() -> CHHapticEngine? {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else {
            return nil
        }

        if engine == nil {
            do {
                let created = try CHHapticEngine()
                created.isAutoShutdownEnabled = false
                created.stoppedHandler = { [weak self] _ in
                    self?.hapticsQueue.async {
                        self?.engineNeedsStart = true
                        self?.activePlayers.removeAll()
                    }
                }
                created.resetHandler = { [weak self] in
                    self?.hapticsQueue.async {
                        self?.engineNeedsStart = true
                        self?.activePlayers.removeAll()
                        _ = self?.ensureEngineLocked()
                    }
                }
                engine = created
                engineNeedsStart = true
            } catch {
                engine = nil
                engineNeedsStart = true
                return nil
            }
        }

        if engineNeedsStart, let currentEngine = engine {
            do {
                try currentEngine.start()
                engineNeedsStart = false
            } catch {
                engineNeedsStart = true
                return nil
            }
        }

        return engine
    }

    private func playEventsLocked(_ events: [CHHapticEvent]) {
        guard !events.isEmpty, let currentEngine = ensureEngineLocked() else {
            return
        }
        do {
            let pattern = try CHHapticPattern(events: events, parameters: [])
            let player = try currentEngine.makePlayer(with: pattern)
            if activePlayers.count >= 8 {
                activePlayers.removeFirst(activePlayers.count - 7)
            }
            activePlayers.append(player)
            try player.start(atTime: CHHapticTimeImmediate)
        } catch {
            engineNeedsStart = true
        }
    }

    private func transientEvent(
        intensity: Float,
        sharpness: Float,
        relativeTime: TimeInterval = 0
    ) -> CHHapticEvent {
        return CHHapticEvent(
            eventType: .hapticTransient,
            parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: sharpness),
            ],
            relativeTime: relativeTime
        )
    }

    private func continuousEvent(
        intensity: Float,
        sharpness: Float,
        relativeTime: TimeInterval = 0,
        duration: TimeInterval
    ) -> CHHapticEvent {
        return CHHapticEvent(
            eventType: .hapticContinuous,
            parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: sharpness),
            ],
            relativeTime: relativeTime,
            duration: duration
        )
    }

    @objc public func edgeTick(_ call: CAPPluginCall) {
        let intensity = clampUnit(call.getDouble("intensity"), fallback: 0.7)
        if intensity <= 0.01 {
            call.resolve()
            return
        }
        let sharpness = clampUnit(call.getDouble("sharpness"), fallback: 0.85)
        let event = transientEvent(intensity: intensity, sharpness: sharpness)

        hapticsQueue.async { [weak self] in
            self?.playEventsLocked([event])
        }
        call.resolve()
    }

    @objc public func surfaceTexture(_ call: CAPPluginCall) {
        let intensity = clampUnit(call.getDouble("intensity"), fallback: 0.45)
        let velocity = clampUnit(call.getDouble("velocityNorm"), fallback: 0.5)
        if intensity <= 0.01 || velocity <= 0.02 {
            call.resolve()
            return
        }
        let sharpness = clampUnit(call.getDouble("sharpness"), fallback: 0.5)
        let material = sanitizeMaterial(call.getString("material"))
        let duration = clampDurationSeconds(call.getInt("durationMs"), fallbackMs: 24)
        let scaled = min(1.0, max(0.05, intensity * (0.45 + 0.55 * velocity)))

        let events: [CHHapticEvent]
        switch material {
        case "smooth":
            events = [continuousEvent(intensity: scaled * 0.55, sharpness: 0.2, duration: duration)]
        case "paper":
            events = [
                transientEvent(intensity: scaled * 0.55, sharpness: min(1.0, 0.55 + sharpness * 0.35), relativeTime: 0),
                transientEvent(intensity: scaled * 0.45, sharpness: min(1.0, 0.6 + sharpness * 0.3), relativeTime: 0.016),
            ]
        case "metal":
            events = [
                transientEvent(intensity: min(1.0, scaled * 0.9), sharpness: min(1.0, 0.75 + sharpness * 0.25)),
            ]
        case "organic":
            events = [continuousEvent(intensity: scaled * 0.75, sharpness: 0.3, duration: duration)]
        case "water":
            events = [
                continuousEvent(intensity: scaled * 0.5, sharpness: 0.15, relativeTime: 0, duration: min(duration, 0.04)),
                continuousEvent(intensity: scaled * 0.35, sharpness: 0.1, relativeTime: 0.025, duration: min(duration, 0.04)),
            ]
        case "wood":
            events = [
                transientEvent(intensity: scaled * 0.75, sharpness: 0.4, relativeTime: 0),
                transientEvent(intensity: scaled * 0.5, sharpness: 0.35, relativeTime: 0.018),
            ]
        case "stone":
            events = [
                transientEvent(intensity: scaled * 0.85, sharpness: 0.7, relativeTime: 0),
                transientEvent(intensity: scaled * 0.8, sharpness: 0.55, relativeTime: 0.015),
            ]
        case "hazard":
            events = [
                transientEvent(intensity: scaled, sharpness: 0.95, relativeTime: 0),
                transientEvent(intensity: scaled, sharpness: 0.95, relativeTime: 0.024),
            ]
        case "string":
            events = [
                transientEvent(intensity: min(1.0, scaled * 0.95), sharpness: 0.85, relativeTime: 0),
                continuousEvent(intensity: scaled * 0.45, sharpness: 0.55, relativeTime: 0.01, duration: min(duration, 0.06)),
            ]
        default:
            events = [continuousEvent(intensity: scaled * 0.55, sharpness: 0.25, duration: duration)]
        }

        hapticsQueue.async { [weak self] in
            self?.playEventsLocked(events)
        }
        call.resolve()
    }

    @objc public func heartbeat(_ call: CAPPluginCall) {
        let bpm = clampBpm(call.getInt("bpm"), fallback: 72)
        let intensity = clampUnit(call.getDouble("intensity"), fallback: 0.7)
        if intensity <= 0.01 {
            call.resolve()
            return
        }
        let beatPeriod = 60.0 / Double(bpm)
        let gap = min(0.18, max(0.065, beatPeriod * 0.22))
        let events = [
            transientEvent(intensity: intensity, sharpness: 0.35, relativeTime: 0),
            transientEvent(intensity: min(1.0, max(0.1, intensity * 0.78)), sharpness: 0.5, relativeTime: gap),
        ]

        hapticsQueue.async { [weak self] in
            self?.playEventsLocked(events)
        }
        call.resolve()
    }

    @objc public func hazardPulse(_ call: CAPPluginCall) {
        let intensity = clampUnit(call.getDouble("intensity"), fallback: 0.85)
        if intensity <= 0.01 {
            call.resolve()
            return
        }
        let isHot = call.getString("severity") == "hot"
        var events = [
            transientEvent(intensity: intensity, sharpness: 0.95, relativeTime: 0),
            transientEvent(intensity: intensity, sharpness: 0.95, relativeTime: 0.07),
        ]
        if isHot {
            events.append(
                transientEvent(
                    intensity: min(1.0, max(0.1, intensity * 0.9)),
                    sharpness: 1.0,
                    relativeTime: 0.14
                )
            )
        }

        hapticsQueue.async { [weak self] in
            self?.playEventsLocked(events)
        }
        call.resolve()
    }

    @objc public func stop(_ call: CAPPluginCall) {
        hapticsQueue.async { [weak self] in
            guard let self = self else { return }
            for player in self.activePlayers {
                try? player.stop(atTime: CHHapticTimeImmediate)
            }
            self.activePlayers.removeAll()
        }
        call.resolve()
    }

    @objc public func getCapabilities(_ call: CAPPluginCall) {
        let supportsHaptics = CHHapticEngine.capabilitiesForHardware().supportsHaptics
        call.resolve([
            "platform": "ios",
            "supported": supportsHaptics,
            "hasLraComposition": false,
            "hasCoreHaptics": supportsHaptics,
            "hasWebVibrate": false,
        ])
    }
}
