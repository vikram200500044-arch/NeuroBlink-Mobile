
// =====================================================
// NEUROBLINK CONNECT AI
// Mobile Clinical Edition V1.0
// Main Application Controller
// =====================================================

import { BlinkEngine } from "./blink_engine.js";

const MEDIAPIPE_VERSION = "0.10.21";

const MEDIAPIPE_URL =
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;

const MODEL_URL =
    "https://storage.googleapis.com/mediapipe-models/" +
    "face_landmarker/face_landmarker/float16/1/" +
    "face_landmarker.task";

const engine = new BlinkEngine();

const $ = id => document.getElementById(id);

const video = $("cameraFeed");
const overlay = $("faceOverlay");
const overlayContext = overlay.getContext("2d");

let faceLandmarker = null;
let mediaStream = null;
let running = false;
let starting = false;
let animationFrame = null;
let lastVideoTime = -1;
let lastStatus = "";
let lastMessage = "";
let lastRender = 0;
let lastResultTime = 0;
let wakeLock = null;
let audioContext = null;
let events = [];


// =====================================================
// LOCAL STORAGE
// =====================================================

function readStorage(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem(key))
            ?? fallback;
    } catch {
        return fallback;
    }
}

function writeStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        console.warn("Storage unavailable", error);
    }
}

events = readStorage("neuroblink_events", []);

if (!Array.isArray(events)) {
    events = [];
}

engine.updateSettings(
    readStorage("neuroblink_settings", {})
);

function loadSettingsUI() {
    $("earThreshold").value =
        engine.settings.earThreshold;

    $("headSensitivity").value =
        engine.settings.headSensitivity;

    $("warningDuration").value =
        engine.settings.warningDuration;

    $("emergencyDuration").value =
        engine.settings.emergencyDuration;
}


// =====================================================
// EVENT MANAGEMENT
// =====================================================

function addEvent(type, message) {

    events.unshift({
        time: new Date().toISOString(),
        type,
        message
    });

    events = events.slice(0, 1000);

    writeStorage("neuroblink_events", events);

    renderEvents();
}

function renderEvents() {

    const query = $("eventSearch").value
        .trim().toLowerCase();

    const list = $("eventList");

    list.replaceChildren();

    const filtered = events.filter(event =>
        `${event.type} ${event.message} ${event.time}`
            .toLowerCase().includes(query)
    );

    if (!filtered.length) {
        list.textContent = "No monitoring events found.";
        return;
    }

    filtered.forEach(event => {

        const item = document.createElement("div");
        item.className = "event-item";

        const title = document.createElement("strong");
        title.textContent = event.type;

        title.style.color =
            event.type === "EMERGENCY" ? "#C53049" :
            event.type === "WARNING" ? "#A36B12" :
            "#087F8C";

        const message = document.createElement("p");
        message.textContent = event.message;

        const time = document.createElement("small");
        time.textContent =
            new Date(event.time).toLocaleString();

        item.append(title, message, time);
        list.appendChild(item);
    });
}


// =====================================================
// MEDIAPIPE AI INITIALIZATION
// =====================================================

async function initializeAI() {

    if (faceLandmarker) return;

    $("trackingStatus").textContent = "Loading AI";

    $("statusMessage").textContent =
        "Initializing facial landmark model...";

    const {
        FaceLandmarker,
        FilesetResolver
    } = await import(
        `${MEDIAPIPE_URL}/vision_bundle.mjs`
    );

    const vision = await FilesetResolver.forVisionTasks(
        `${MEDIAPIPE_URL}/wasm`
    );

    const options = {
        baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: "GPU"
        },

        runningMode: "VIDEO",
        numFaces: 1,

        minFaceDetectionConfidence: 0.6,
        minFacePresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,

        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false
    };

    try {

        faceLandmarker =
            await FaceLandmarker.createFromOptions(
                vision, options
            );

        addEvent("SYSTEM", "GPU vision engine initialized");

    } catch (gpuError) {

        console.warn("GPU unavailable; using CPU", gpuError);

        options.baseOptions.delegate = "CPU";

        faceLandmarker =
            await FaceLandmarker.createFromOptions(
                vision, options
            );

        addEvent("SYSTEM", "CPU vision engine initialized");
    }
}


// =====================================================
// SCREEN WAKE LOCK
// =====================================================

async function requestWakeLock() {

    try {
        if ("wakeLock" in navigator &&
            document.visibilityState === "visible") {

            wakeLock =
                await navigator.wakeLock.request("screen");
        }
    } catch (error) {
        console.warn("Wake lock unavailable", error);
    }
}

async function releaseWakeLock() {

    if (wakeLock) {
        try {
            await wakeLock.release();
        } catch {}

        wakeLock = null;
    }
}


// =====================================================
// CAMERA CONTROLS
// =====================================================

async function startCamera() {

    if (running || starting) return;

    if (!window.isSecureContext ||
        !navigator.mediaDevices?.getUserMedia) {

        alert(
            "Camera access requires HTTPS or localhost."
        );

        return;
    }

    starting = true;

    $("startCamera").disabled = true;
    $("startCamera").textContent = "Initializing...";

    try {

        const AudioClass =
            window.AudioContext || window.webkitAudioContext;

        if (AudioClass) {
            audioContext ??= new AudioClass();
            await audioContext.resume().catch(() => {});
        }

        await initializeAI();

        mediaStream =
            await navigator.mediaDevices.getUserMedia({

                video: {
                    facingMode: "user",

                    width: {
                        ideal: 640
                    },

                    height: {
                        ideal: 480
                    },

                    frameRate: {
                        ideal: 30,
                        max: 30
                    }
                },

                audio: false
            });

        video.srcObject = mediaStream;

        await video.play();

        overlay.width = video.videoWidth;
        overlay.height = video.videoHeight;

        video.style.transform = "scaleX(-1)";
        overlay.style.transform = "scaleX(-1)";

        engine.reset();

        running = true;

        lastVideoTime = -1;
        lastRender = 0;
        lastResultTime = performance.now();
        lastStatus = "";
        lastMessage = "";

        $("cameraPlaceholder").hidden = true;

        $("startCamera").textContent = "Monitoring";
        $("stopCamera").disabled = false;
        $("calibrateEyes").disabled = false;

        $("connectionStatus").textContent = "ACTIVE";
        $("connectionStatus").classList.add("online");

        mediaStream.getVideoTracks().forEach(track => {
            track.addEventListener("ended", () => {
                if (running) stopCamera();
            });
        });

        addEvent("SYSTEM", "Camera monitoring started");

        requestWakeLock();

        processFrame();

    } catch (error) {

        console.error(error);

        stopCamera();

        $("statusMessage").textContent =
            "Camera or AI initialization failed";

        addEvent("ERROR", error.message);

        alert(
            "Unable to start monitoring:\n" +
            error.message
        );

    } finally {

        starting = false;

        if (!running) {
            $("startCamera").disabled = false;
            $("startCamera").textContent =
                "Start Monitoring";
        }
    }
}

function stopCamera() {

    const wasRunning = running;

    running = false;

    if (animationFrame !== null) {

        cancelAnimationFrame(animationFrame);
        animationFrame = null;
    }

    if (mediaStream) {

        mediaStream.getTracks().forEach(
            track => track.stop()
        );

        mediaStream = null;
    }

    video.pause();
    video.srcObject = null;

    overlayContext.clearRect(
        0, 0, overlay.width, overlay.height
    );

    engine.calibrating = false;
    engine.handleTrackingLoss(performance.now());

    $("cameraPlaceholder").hidden = false;

    $("startCamera").disabled = false;
    $("startCamera").textContent = "Start Monitoring";

    $("stopCamera").disabled = true;
    $("calibrateEyes").disabled = true;

    $("connectionStatus").textContent = "OFFLINE";
    $("connectionStatus").classList.remove("online");

    $("trackingStatus").textContent = "Inactive";

    $("faceStatus").textContent = "Offline";
    $("headMotion").textContent = "—";
    $("earValue").textContent = "—";
    $("leftEar").textContent = "—";
    $("rightEar").textContent = "—";
    $("fpsValue").textContent = "—";
    $("closureDuration").textContent = "—";

    if (engine.manualEmergency || engine.emergencyLatched) {

        updateStatus(
            "EMERGENCY",
            "Local alert active. Monitoring stopped."
        );

    } else {

        updateStatus(
            "STANDBY",
            "Camera monitoring stopped"
        );
    }

    releaseWakeLock();

    if (wasRunning) {
        addEvent("SYSTEM", "Camera monitoring stopped");
    }
}


// =====================================================
// REAL-TIME FRAME PROCESSING
// =====================================================

function processFrame() {

    if (!running) return;

    try {

        const now = performance.now();

        if (
            video.readyState >= 2 &&
            video.currentTime !== lastVideoTime
        ) {

            lastVideoTime = video.currentTime;

            const result =
                faceLandmarker.detectForVideo(video, now);

            const landmarks =
                result.faceLandmarks?.[0] ?? null;

            lastResultTime = performance.now();

            const metrics = engine.update(
                landmarks,
                video.videoWidth,
                video.videoHeight,
                now
            );

            drawLandmarks(landmarks);

            // Limit dashboard updates to 10 per second.
            // Detection still runs on each available frame.

            if (now - lastRender >= 100) {

                updateDashboard(metrics);
                lastRender = now;
            }

            // Alert transitions are checked every frame.

            handleAlert(metrics);
        }

        animationFrame =
            requestAnimationFrame(processFrame);

    } catch (error) {

        console.error("Vision processing error", error);

        stopCamera();

        addEvent("ERROR", error.message);

        $("statusMessage").textContent =
            "Vision processing interrupted";
    }
}


// =====================================================
// FACIAL LANDMARK OVERLAY
// =====================================================

function drawLandmarks(landmarks) {

    const width = overlay.width;
    const height = overlay.height;

    overlayContext.clearRect(0, 0, width, height);

    if (!landmarks) return;

    const eyeContours = [
        [33, 160, 158, 133, 153, 144, 33],
        [362, 385, 387, 263, 373, 380, 362]
    ];

    overlayContext.strokeStyle = "#52D8CC";
    overlayContext.fillStyle = "#52D8CC";
    overlayContext.lineWidth = 2;

    eyeContours.forEach(indices => {

        overlayContext.beginPath();

        indices.forEach((index, i) => {

            const point = landmarks[index];

            const x = point.x * width;
            const y = point.y * height;

            if (i === 0) {
                overlayContext.moveTo(x, y);
            } else {
                overlayContext.lineTo(x, y);
            }
        });

        overlayContext.stroke();

        indices.forEach(index => {

            const point = landmarks[index];

            overlayContext.beginPath();

            overlayContext.arc(
                point.x * width,
                point.y * height,
                2.5,
                0,
                Math.PI * 2
            );

            overlayContext.fill();
        });
    });

    const nose = landmarks[1];

    overlayContext.beginPath();

    overlayContext.arc(
        nose.x * width,
        nose.y * height,
        3,
        0,
        Math.PI * 2
    );

    overlayContext.fill();

    // Facial tracking boundary.

    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;

    landmarks.forEach(point => {

        minX = Math.min(minX, point.x);
        minY = Math.min(minY, point.y);

        maxX = Math.max(maxX, point.x);
        maxY = Math.max(maxY, point.y);
    });

    overlayContext.strokeStyle =
        "rgba(82,216,204,0.65)";

    overlayContext.lineWidth = 1.5;

    overlayContext.strokeRect(
        minX * width,
        minY * height,
        (maxX - minX) * width,
        (maxY - minY) * height
    );
}


// =====================================================
// DASHBOARD TELEMETRY
// =====================================================

function formatNumber(value, digits = 3) {

    return Number.isFinite(value)
        ? value.toFixed(digits)
        : "—";
}

function formatTime(seconds) {

    const total = Math.max(0, Math.floor(seconds));

    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;

    return [h, m, s]
        .map(value => String(value).padStart(2, "0"))
        .join(":");
}

function updateDashboard(metrics) {

    $("blinkCount").textContent =
        metrics.totalBlinks;

    $("earValue").textContent =
        formatNumber(metrics.meanEAR);

    $("leftEar").textContent =
        formatNumber(metrics.leftEAR);

    $("rightEar").textContent =
        formatNumber(metrics.rightEAR);

    $("fpsValue").textContent =
        formatNumber(metrics.fps, 1);

    $("headMotion").textContent =
        metrics.headMotion;

    $("closureDuration").textContent =
        metrics.faceVisible
            ? formatNumber(metrics.closureDuration, 2) + " s"
            : "—";

    $("faceStatus").textContent =
        metrics.faceVisible ? "Visible" : "Not found";

    $("trackingStatus").textContent =
        metrics.faceVisible ? "Tracking" : "Searching";

    $("sessionTimer").textContent =
        formatTime(metrics.sessionDuration);

    $("calibrationProgress").value =
        metrics.calibrationProgress;

    $("calibrationMessage").textContent =
        metrics.calibrationMessage;

    $("calibrateEyes").disabled =
        !running || metrics.calibrating;

    $("calibrateEyes").textContent =
        metrics.calibrating
            ? "Calibrating..."
            : "Calibrate Eyes";

    $("blinkRate").textContent =
        metrics.blinkRate;

    $("averageBlink").textContent =
        metrics.averageBlink > 0
            ? Math.round(metrics.averageBlink) + " ms"
            : "—";

    $("warningCount").textContent =
        metrics.warningCount;

    $("emergencyCount").textContent =
        metrics.emergencyCount;

    updateStatus(
        metrics.status,
        metrics.statusMessage
    );

    drawChart(
        $("earChart"),
        metrics.earHistory,
        metrics.threshold,
        metrics.faceVisible
    );

    if ($("analytics").classList.contains("active")) {

        drawChart(
            $("analyticsChart"),
            metrics.earHistory,
            metrics.threshold,
            metrics.faceVisible
        );
    }
}


// =====================================================
// STATUS AND EMERGENCY ALERTS
// =====================================================

function updateStatus(status, message) {

    const card = $("statusCard");

    card.classList.remove(
        "safe", "warning", "emergency"
    );

    if (status === "SAFE") {
        card.classList.add("safe");
    }

    if (status === "WARNING") {
        card.classList.add("warning");
    }

    if (status === "EMERGENCY") {
        card.classList.add("emergency");
    }

    // Avoid implying a medically confirmed safe condition.

    $("patientStatus").textContent =
        status === "SAFE" ? "NO ALERT" : status;

    $("statusMessage").textContent = message;
}

function playAlert(emergency = false) {

    if ("vibrate" in navigator) {

        navigator.vibrate(
            emergency
                ? [400, 150, 400, 150, 400]
                : [200, 100, 200]
        );
    }

    if (!audioContext ||
        audioContext.state !== "running") return;

    try {

        const oscillator =
            audioContext.createOscillator();

        const gain =
            audioContext.createGain();

        oscillator.type = "sine";

        oscillator.frequency.value =
            emergency ? 880 : 520;

        const now = audioContext.currentTime;

        gain.gain.setValueAtTime(0.001, now);

        gain.gain.exponentialRampToValueAtTime(
            0.12, now + 0.03
        );

        gain.gain.exponentialRampToValueAtTime(
            0.001, now + 0.7
        );

        oscillator.connect(gain);
        gain.connect(audioContext.destination);

        oscillator.start(now);
        oscillator.stop(now + 0.75);

    } catch (error) {

        console.warn("Audio alert unavailable", error);
    }
}

function handleAlert(metrics) {

    if (
        metrics.status === lastStatus &&
        metrics.statusMessage === lastMessage
    ) return;

    const previousStatus = lastStatus;

    lastStatus = metrics.status;
    lastMessage = metrics.statusMessage;

    if (
        metrics.status === "WARNING" ||
        metrics.status === "EMERGENCY"
    ) {

        addEvent(
            metrics.status,
            metrics.statusMessage
        );

        if (previousStatus !== metrics.status) {

            playAlert(
                metrics.status === "EMERGENCY"
            );
        }

    } else if (metrics.status === "UNAVAILABLE") {

        addEvent(
            "SYSTEM",
            "Face tracking unavailable"
        );
    }

    updateStatus(
        metrics.status,
        metrics.statusMessage
    );
}


// =====================================================
// LIVE EAR WAVEFORM
// =====================================================

function drawChart(canvas, values, threshold, valid) {

    const ctx = canvas.getContext("2d");

    const width = canvas.width;
    const height = canvas.height;

    const padding = 35;

    const chartWidth = width - padding - 12;
    const chartHeight = height - 35;

    const yMax = 0.65;

    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(0, 0, width, height);

    ctx.font = "11px Arial";

    for (let i = 0; i <= 5; i++) {

        const y = 10 + i * chartHeight / 5;

        ctx.strokeStyle = "#DFE7EE";
        ctx.lineWidth = 1;

        ctx.beginPath();
        ctx.moveTo(padding, y);
        ctx.lineTo(width - 12, y);
        ctx.stroke();

        ctx.fillStyle = "#64748B";

        ctx.fillText(
            (yMax * (1 - i / 5)).toFixed(2),
            3,
            y + 4
        );
    }

    if (!valid || values.length < 2) {

        ctx.fillStyle = "#64748B";
        ctx.textAlign = "center";

        ctx.fillText(
            "Awaiting valid eye signal",
            width / 2,
            height / 2
        );

        ctx.textAlign = "left";
        return;
    }

    const yThreshold =
        10 + chartHeight *
        (1 - threshold / yMax);

    ctx.strokeStyle = "#D69E2E";
    ctx.setLineDash([6, 5]);

    ctx.beginPath();
    ctx.moveTo(padding, yThreshold);
    ctx.lineTo(width - 12, yThreshold);
    ctx.stroke();

    ctx.setLineDash([]);

    ctx.strokeStyle = "#087F8C";
    ctx.lineWidth = 2.5;

    ctx.beginPath();

    values.forEach((value, index) => {

        const x = padding +
            index / (values.length - 1) * chartWidth;

        const clamped =
            Math.min(yMax, Math.max(0, value));

        const y = 10 + chartHeight *
            (1 - clamped / yMax);

        if (index === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    });

    ctx.stroke();

    ctx.fillStyle = "#64748B";

    ctx.fillText(
        "Recent eye activity",
        padding,
        height - 7
    );
}


// =====================================================
// EYE CALIBRATION
// =====================================================

$("calibrateEyes").addEventListener("click", () => {

    if (!running) return;

    if (!engine.faceVisible) {

        alert(
            "Position your face clearly in front of the camera."
        );

        return;
    }

    engine.startCalibration();

    $("calibrationProgress").value = 0;

    $("calibrationMessage").textContent =
        "Look straight ahead with naturally open eyes.";

    $("calibrateEyes").disabled = true;

    addEvent("SYSTEM", "Eye calibration started");
});


// =====================================================
// NAVIGATION
// =====================================================

document.querySelectorAll(".nav-button")
    .forEach(button => {

        button.addEventListener("click", () => {

            const page = button.dataset.page;

            document.querySelectorAll(".page")
                .forEach(section => {

                    section.classList.toggle(
                        "active",
                        section.id === page
                    );
                });

            document.querySelectorAll(".nav-button")
                .forEach(nav => {

                    nav.classList.toggle(
                        "active",
                        nav === button
                    );
                });

            window.scrollTo({
                top: 0,
                behavior: "smooth"
            });

            if (page === "history") {
                renderEvents();
            }

            if (page === "analytics" && running) {
                updateDashboard(engine.getMetrics());
            }
        });
    });


// =====================================================
// SETTINGS
// =====================================================

$("saveSettings").addEventListener("click", () => {

    const values = {
        earThreshold:
            Number($("earThreshold").value),

        headSensitivity:
            Number($("headSensitivity").value),

        warningDuration:
            Number($("warningDuration").value),

        emergencyDuration:
            Number($("emergencyDuration").value)
    };

    if (
        Object.values(values).some(
            value => !Number.isFinite(value) || value <= 0
        )
    ) {

        alert("Enter valid detection settings.");
        return;
    }

    if (
        values.emergencyDuration <=
        values.warningDuration
    ) {

        alert(
            "Emergency duration must exceed warning duration."
        );

        return;
    }

    engine.updateSettings(values);

    writeStorage(
        "neuroblink_settings",
        engine.settings
    );

    loadSettingsUI();

    addEvent("SYSTEM", "Detection settings updated");

    alert(
        "Configuration saved.\n" +
        "Manual EAR threshold applies when uncalibrated."
    );
});

$("resetSettings").addEventListener("click", () => {

    engine.updateSettings(engine.defaults);

    writeStorage(
        "neuroblink_settings",
        engine.settings
    );

    loadSettingsUI();

    addEvent("SYSTEM", "Default settings restored");
});


// =====================================================
// MANUAL SOS
// =====================================================

$("manualSOS").addEventListener("click", async () => {

    if (!confirm(
        "Activate a local emergency alert?\n" +
        "This does not contact emergency services."
    )) return;

    try {

        const AudioClass =
            window.AudioContext || window.webkitAudioContext;

        if (AudioClass) {
            audioContext ??= new AudioClass();
            await audioContext.resume();
        }

    } catch {}

    engine.triggerSOS();

    handleAlert(engine.getMetrics());
});

$("resetAlert").addEventListener("click", () => {

    engine.resetAlert();

    if ("vibrate" in navigator) {
        navigator.vibrate(0);
    }

    if (running) {

        updateDashboard(engine.getMetrics());
        handleAlert(engine.getMetrics());

    } else {

        updateStatus(
            "STANDBY",
            "Monitoring is inactive"
        );

        lastStatus = "STANDBY";
        lastMessage = "";
    }

    addEvent("SYSTEM", "Local alert acknowledged");
});


// =====================================================
// CSV REPORT EXPORT
// =====================================================

$("exportEvents").addEventListener("click", () => {

    if (!events.length) {

        alert("No events available for export.");
        return;
    }

    const escapeCSV = value => {

        let text = String(value);

        // Prevent spreadsheet formula injection.

        if (/^[=+\-@\t\r]/.test(text)) {
            text = "'" + text;
        }

        return '"' +
            text.replaceAll('"', '""') + '"';
    };

    const rows = [
        ["Timestamp", "Type", "Message"],
        ...events.map(event => [
            event.time,
            event.type,
            event.message
        ])
    ];

    const csv = rows.map(
        row => row.map(escapeCSV).join(",")
    ).join("\r\n");

    const blob = new Blob(
        [csv],
        { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;

    link.download =
        "NeuroBlink_Report_" +
        new Date().toISOString().slice(0, 10) +
        ".csv";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(
        () => URL.revokeObjectURL(url),
        1000
    );
});

$("clearEvents").addEventListener("click", () => {

    if (!confirm("Delete all local event history?")) {
        return;
    }

    events = [];

    writeStorage("neuroblink_events", events);

    renderEvents();
});

$("eventSearch").addEventListener(
    "input", renderEvents
);


// =====================================================
// MONITORING SAFETY AND LIFECYCLE
// =====================================================

document.addEventListener("visibilitychange", () => {

    if (document.hidden && running) {

        stopCamera();

        addEvent(
            "SYSTEM",
            "Monitoring stopped when app became hidden"
        );
    }
});

window.addEventListener("pagehide", () => {

    if (running) stopCamera();
});

setInterval(() => {

    if (
        running &&
        performance.now() - lastResultTime > 1000
    ) {

        engine.handleTrackingLoss(performance.now());

        updateDashboard(engine.getMetrics());

        handleAlert(engine.getMetrics());
    }

}, 500);


// =====================================================
// APPLICATION STARTUP
// =====================================================

$("startCamera").addEventListener(
    "click", startCamera
);

$("stopCamera").addEventListener(
    "click", stopCamera
);

loadSettingsUI();
renderEvents();

drawChart($("earChart"), [], 0.22, false);
drawChart($("analyticsChart"), [], 0.22, false);

updateStatus(
    "STANDBY",
    "Start camera to begin monitoring"
);

console.log(
    "NeuroBlink Connect AI Mobile V1.0 initialized"
);
// PWA SERVICE WORKER REGISTRATION

if ("serviceWorker" in navigator && window.isSecureContext) {

    window.addEventListener("load", async () => {

        try {

            const registration =
                await navigator.serviceWorker.register("./sw.js");

            console.log(
                "NeuroBlink service worker registered:",
                registration.scope
            );

        } catch (error) {

            console.error(
                "Service worker registration failed:",
                error
            );

        }

    });
}