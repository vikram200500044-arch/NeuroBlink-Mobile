
// =====================================================
// NEUROBLINK CONNECT AI
// Mobile Clinical Edition V1.0
// Smart Eye Blink & Head Motion Detection Engine
// =====================================================

export class BlinkEngine {

    constructor() {

        this.defaults = {
            earThreshold: 0.22,
            headSensitivity: 0.055,
            warningDuration: 1.5,
            emergencyDuration: 3.0,
            minBlinkDuration: 60,
            maxBlinkDuration: 650,
            blinkCooldown: 120,
            calibrationDuration: 4000,
            calibrationTimeout: 20000,
            minimumSamples: 20
        };

        this.settings = { ...this.defaults };

        this.leftEye = [362, 385, 387, 263, 373, 380];
        this.rightEye = [33, 160, 158, 133, 153, 144];

        this.reset();
    }

    reset() {

        this.totalBlinks = 0;
        this.blinkDurations = [];
        this.blinkTimestamps = [];

        this.closedSince = null;
        this.lastBlinkTime = -Infinity;
        this.eyeClosed = false;

        this.leftEAR = null;
        this.rightEAR = null;
        this.meanEAR = null;

        this.baselineLeft = null;
        this.baselineRight = null;

        this.calibrating = false;
        this.calibrated = false;
        this.calibrationStart = 0;
        this.calibrationSamples = [];
        this.calibrationProgress = 0;
        this.calibrationMessage = "Eye calibration pending";

        this.headHistory = [];
        this.headShakeUntil = 0;
        this.lastHeadShake = -Infinity;
        this.smoothedYaw = null;
        this.headRoll = 0;

        this.earHistory = [];
        this.lastFrameTime = null;
        this.fps = 0;

        this.warningCount = 0;
        this.emergencyCount = 0;

        this.status = "STANDBY";
        this.statusMessage = "Waiting for camera";
        this.manualEmergency = false;
        this.emergencyLatched = false;

        this.faceVisible = false;
        this.sessionStart = performance.now();
    }

    updateSettings(values) {

        const next = { ...this.settings };

        for (const key of Object.keys(this.defaults)) {
            if (values[key] !== undefined) {
                const value = Number(values[key]);
                if (Number.isFinite(value)) {
                    next[key] = value;
                }
            }
        }

        next.earThreshold = Math.min(
            0.5, Math.max(0.05, next.earThreshold)
        );

        next.headSensitivity = Math.min(
            0.15, Math.max(0.025, next.headSensitivity)
        );

        next.warningDuration = Math.min(
            5, Math.max(0.5, next.warningDuration)
        );

        next.emergencyDuration = Math.min(
            10,
            Math.max(
                next.warningDuration + 0.1,
                next.emergencyDuration
            )
        );

        this.settings = next;
    }

    // -------------------------------------------------
    // GEOMETRIC CALCULATIONS
    // -------------------------------------------------

    distance(a, b, width, height) {

        return Math.hypot(
            (a.x - b.x) * width,
            (a.y - b.y) * height
        );
    }

    calculateEAR(landmarks, indices, width, height) {

        const points = indices.map(i => landmarks[i]);

        const vertical1 = this.distance(
            points[1], points[5], width, height
        );

        const vertical2 = this.distance(
            points[2], points[4], width, height
        );

        const horizontal = this.distance(
            points[0], points[3], width, height
        );

        if (horizontal < 1) return NaN;

        return (vertical1 + vertical2) /
               (2 * horizontal);
    }

    smooth(previous, current, alpha = 0.65) {

        if (previous === null) return current;

        return alpha * current +
               (1 - alpha) * previous;
    }

    median(values) {

        const sorted = [...values].sort((a, b) => a - b);
        const middle = Math.floor(sorted.length / 2);

        return sorted.length % 2
            ? sorted[middle]
            : (sorted[middle - 1] + sorted[middle]) / 2;
    }

    // -------------------------------------------------
    // SMART EYE CALIBRATION
    // -------------------------------------------------

    startCalibration() {

        this.calibrating = true;
        this.calibrationStart = performance.now();
        this.calibrationSamples = [];
        this.calibrationProgress = 0;

        this.calibrationMessage =
            "Look straight ahead with naturally open eyes";

        this.closedSince = null;
        this.eyeClosed = false;
    }

    updateCalibration(left, right, now) {

        if (!this.calibrating) return;

        const elapsed = now - this.calibrationStart;

        if (elapsed > this.settings.calibrationTimeout) {

            this.calibrating = false;
            this.calibrationProgress = 0;

            this.calibrationMessage =
                "Calibration unsuccessful. Adjust lighting and retry.";

            return;
        }

        const valid =
            Number.isFinite(left) &&
            Number.isFinite(right) &&
            left > 0.09 &&
            right > 0.09 &&
            left < 0.65 &&
            right < 0.65 &&
            Math.abs(left - right) < 0.15;

        if (valid) {
            this.calibrationSamples.push({ left, right });
        }

        const timeProgress =
            elapsed / this.settings.calibrationDuration;

        const sampleProgress =
            this.calibrationSamples.length /
            this.settings.minimumSamples;

        this.calibrationProgress = Math.min(
            99,
            Math.round(
                Math.min(timeProgress, sampleProgress) * 100
            )
        );

        if (
            elapsed >= this.settings.calibrationDuration &&
            this.calibrationSamples.length >=
                this.settings.minimumSamples
        ) {

            const leftValues =
                this.calibrationSamples.map(s => s.left);

            const rightValues =
                this.calibrationSamples.map(s => s.right);

            // Exclude lower samples caused by natural blinks.
            leftValues.sort((a, b) => a - b);
            rightValues.sort((a, b) => a - b);

            this.baselineLeft = this.median(
                leftValues.slice(
                    Math.floor(leftValues.length * 0.3)
                )
            );

            this.baselineRight = this.median(
                rightValues.slice(
                    Math.floor(rightValues.length * 0.3)
                )
            );

            this.calibrating = false;
            this.calibrated = true;
            this.calibrationProgress = 100;

            this.calibrationMessage =
                "Eye calibration completed successfully";

            this.closedSince = null;
            this.eyeClosed = false;
        }
    }

    getThresholds() {

        if (this.calibrated) {

            return {
                left: Math.max(0.05, this.baselineLeft * 0.72),
                right: Math.max(0.05, this.baselineRight * 0.72)
            };
        }

        return {
            left: this.settings.earThreshold,
            right: this.settings.earThreshold
        };
    }

    // -------------------------------------------------
    // BILATERAL BLINK DETECTION
    // -------------------------------------------------

    detectBlink(now) {

        const threshold = this.getThresholds();

        const bothClosed =
            this.leftEAR < threshold.left &&
            this.rightEAR < threshold.right;

        const bothOpen =
            this.leftEAR > threshold.left * 1.08 &&
            this.rightEAR > threshold.right * 1.08;

        if (bothClosed && !this.eyeClosed) {

            this.eyeClosed = true;
            this.closedSince = now;

        } else if (bothOpen && this.eyeClosed) {

            const duration = now - this.closedSince;

            const validBlink =
                duration >= this.settings.minBlinkDuration &&
                duration <= this.settings.maxBlinkDuration &&
                now - this.lastBlinkTime >=
                    this.settings.blinkCooldown;

            if (validBlink) {

                this.totalBlinks++;
                this.lastBlinkTime = now;

                this.blinkDurations.push(duration);
                this.blinkTimestamps.push(now);

                if (this.blinkDurations.length > 500) {
                    this.blinkDurations.shift();
                }
            }

            this.eyeClosed = false;
            this.closedSince = null;
        }

        // Reject sustained single-eye closure as bilateral closure.
        if (this.eyeClosed && !bothClosed && !bothOpen) {

            const oneClearlyOpen =
                this.leftEAR > threshold.left * 1.15 ||
                this.rightEAR > threshold.right * 1.15;

            if (oneClearlyOpen) {
                this.eyeClosed = false;
                this.closedSince = null;
            }
        }
    }

    // -------------------------------------------------
    // SENSITIVE HEAD SHAKE DETECTION
    // -------------------------------------------------

    detectHeadMotion(landmarks, width, height, now) {

        const nose = landmarks[1];
        const left = landmarks[234];
        const right = landmarks[454];

        const faceWidth = this.distance(
            left, right, width, height
        );

        if (faceWidth < 10) return;

        const dx = (right.x - left.x) * width;
        const dy = (right.y - left.y) * height;

        const midpointX = (left.x + right.x) * width / 2;
        const midpointY = (left.y + right.y) * height / 2;

        // Project nose displacement onto the facial horizontal axis.
        const yaw =
            (
                (nose.x * width - midpointX) * dx +
                (nose.y * height - midpointY) * dy
            ) / (faceWidth * faceWidth);

        this.smoothedYaw = this.smooth(
            this.smoothedYaw, yaw, 0.55
        );

        this.headRoll = Math.atan2(dy, dx) * 180 / Math.PI;

        if (this.headRoll > 90) this.headRoll -= 180;
        if (this.headRoll < -90) this.headRoll += 180;

        this.headHistory.push({
            value: this.smoothedYaw,
            time: now
        });

        this.headHistory = this.headHistory.filter(
            point => now - point.time <= 1400
        );

        if (this.headHistory.length < 5) return;

        const sensitivity = this.settings.headSensitivity;

        let minimum = this.headHistory[0].value;
        let maximum = minimum;

        let direction = 0;
        let extreme = minimum;
        let reversals = 0;

        for (const point of this.headHistory) {

            const value = point.value;

            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);

            if (direction === 0) {

                if (value - extreme >= sensitivity) {
                    direction = 1;
                    extreme = value;
                } else if (extreme - value >= sensitivity) {
                    direction = -1;
                    extreme = value;
                }

            } else if (direction === 1) {

                extreme = Math.max(extreme, value);

                if (extreme - value >= sensitivity) {
                    reversals++;
                    direction = -1;
                    extreme = value;
                }

            } else {

                extreme = Math.min(extreme, value);

                if (value - extreme >= sensitivity) {
                    reversals++;
                    direction = 1;
                    extreme = value;
                }
            }
        }

        const movementRange = maximum - minimum;

        if (
            movementRange >= sensitivity &&
            reversals >= 1 &&
            now - this.lastHeadShake > 2500
        ) {

            this.headShakeUntil = now + 2500;
            this.lastHeadShake = now;
            this.headHistory = [];
        }
    }

    // -------------------------------------------------
    // EMERGENCY DECISION SYSTEM
    // -------------------------------------------------

    setStatus(status, message) {

        if (status !== this.status) {

            if (status === "WARNING") {
                this.warningCount++;
            }

            if (status === "EMERGENCY") {
                this.emergencyCount++;
            }
        }

        this.status = status;
        this.statusMessage = message;
    }

    evaluateStatus(now) {

        if (this.manualEmergency || this.emergencyLatched) {

            this.setStatus(
                "EMERGENCY",
                this.manualEmergency
                    ? "Manual SOS activated"
                    : "Prolonged eye closure alert"
            );

            return;
        }

        if (!this.faceVisible) {

            this.setStatus(
                "UNAVAILABLE",
                "Face not visible. Monitoring unavailable."
            );

            return;
        }

        if (this.calibrating) {

            this.setStatus(
                "CALIBRATING",
                "Personalizing eye detection"
            );

            return;
        }

        const closure = this.getClosureDuration(now);

        if (closure >= this.settings.emergencyDuration) {

            this.emergencyLatched = true;

            this.setStatus(
                "EMERGENCY",
                "Prolonged eye closure detected"
            );

        } else if (closure >= this.settings.warningDuration) {

            this.setStatus(
                "WARNING",
                "Extended eye closure detected"
            );

        } else if (now < this.headShakeUntil) {

            this.setStatus(
                "WARNING",
                "Head shake detected"
            );

        } else if (Math.abs(this.headRoll) > 18) {

            this.setStatus(
                "WARNING",
                "Significant head tilt detected"
            );

        } else {

            this.setStatus(
                "SAFE",
                "No configured alert detected"
            );
        }
    }

    triggerSOS() {

        this.manualEmergency = true;
        this.emergencyLatched = true;

        this.setStatus(
            "EMERGENCY",
            "Manual SOS activated"
        );
    }

    resetAlert() {

        this.manualEmergency = false;
        this.emergencyLatched = false;
        this.headShakeUntil = 0;

        this.evaluateStatus(performance.now());
    }

    getClosureDuration(now = performance.now()) {

        if (!this.eyeClosed || this.closedSince === null) {
            return 0;
        }

        return (now - this.closedSince) / 1000;
    }

    // -------------------------------------------------
    // MAIN REAL-TIME PROCESSING
    // -------------------------------------------------

    update(landmarks, width, height, now = performance.now()) {

        if (this.lastFrameTime !== null) {

            const delta = now - this.lastFrameTime;

            if (delta > 0) {

                this.fps = this.smooth(
                    this.fps, 1000 / delta, 0.15
                );
            }

            // Do not count unobserved time as eye closure.
            if (delta > 250) {
                this.eyeClosed = false;
                this.closedSince = null;
                this.headHistory = [];
            }
        }

        this.lastFrameTime = now;

        if (
            !landmarks ||
            landmarks.length < 468 ||
            width <= 0 ||
            height <= 0
        ) {

            return this.handleTrackingLoss(now);
        }

        const rawLeft = this.calculateEAR(
            landmarks, this.leftEye, width, height
        );

        const rawRight = this.calculateEAR(
            landmarks, this.rightEye, width, height
        );

        if (
            !Number.isFinite(rawLeft) ||
            !Number.isFinite(rawRight)
        ) {

            return this.handleTrackingLoss(now);
        }

        this.faceVisible = true;

        this.leftEAR = this.smooth(this.leftEAR, rawLeft);
        this.rightEAR = this.smooth(this.rightEAR, rawRight);

        this.meanEAR =
            (this.leftEAR + this.rightEAR) / 2;

        this.earHistory.push(this.meanEAR);

        if (this.earHistory.length > 180) {
            this.earHistory.shift();
        }

        if (this.calibrating) {

            this.updateCalibration(rawLeft, rawRight, now);

        } else {

            this.detectBlink(now);
            this.detectHeadMotion(
                landmarks, width, height, now
            );
        }

        this.evaluateStatus(now);

        return this.getMetrics(now);
    }

    handleTrackingLoss(now) {

        this.faceVisible = false;
        this.eyeClosed = false;
        this.closedSince = null;

        this.leftEAR = null;
        this.rightEAR = null;
        this.meanEAR = null;

        this.headHistory = [];
        this.smoothedYaw = null;
        this.headRoll = 0;

        if (this.calibrating) {
            this.updateCalibration(NaN, NaN, now);
        }

        this.evaluateStatus(now);

        return this.getMetrics(now);
    }

    // -------------------------------------------------
    // DASHBOARD TELEMETRY
    // -------------------------------------------------

    getMetrics(now = performance.now()) {

        this.blinkTimestamps = this.blinkTimestamps.filter(
            time => now - time <= 60000
        );

        const averageBlink =
            this.blinkDurations.length
                ? this.blinkDurations.reduce(
                    (sum, value) => sum + value, 0
                  ) / this.blinkDurations.length
                : 0;

        const thresholds = this.getThresholds();

        return {

            totalBlinks: this.totalBlinks,

            leftEAR: this.leftEAR,
            rightEAR: this.rightEAR,
            meanEAR: this.meanEAR,

            threshold:
                (thresholds.left + thresholds.right) / 2,

            fps: this.fps,

            closureDuration: this.getClosureDuration(now),

            faceVisible: this.faceVisible,

            headRoll: this.headRoll,

            headMotion: !this.faceVisible
                ? "Unavailable"
                : now < this.headShakeUntil
                    ? "Shake detected"
                    : Math.abs(this.headRoll) > 18
                        ? "Tilt detected"
                        : "Normal",

            status: this.status,
            statusMessage: this.statusMessage,

            calibrated: this.calibrated,
            calibrating: this.calibrating,
            calibrationProgress: this.calibrationProgress,
            calibrationMessage: this.calibrationMessage,

            blinkRate: this.blinkTimestamps.length,
            averageBlink: averageBlink,

            warningCount: this.warningCount,
            emergencyCount: this.emergencyCount,

            earHistory: [...this.earHistory],

            sessionDuration:
                (now - this.sessionStart) / 1000
        };
    }
}
