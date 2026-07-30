// Main Controller
//
// Made with Easy Lens

//@input Component.ScriptComponent lux_retouch
//@input Component.ScriptComponent butterfly_left_cheek
//@input Component.ScriptComponent butterfly_right_cheek
//@input Component.ScriptComponent butterfly_sparkles
//@input Component.ScriptComponent face_events


try {

// Tunable parameters
var IDLE_BREATH_SCALE_MIN = 0.96;
var IDLE_BREATH_SCALE_MAX = 1.04;
var IDLE_BREATH_PERIOD_SEC = 3.5;
var IDLE_ROTATION_DEG = 2.0;

var FLAP_PERIOD_SEC = 0.75; // ~1.3 flaps/sec
var FLAP_SCALE_MIN = 0.94;
var FLAP_SCALE_MAX = 1.06;
var FLAP_ROTATION_DEG = 6.0;

var RETURN_TO_REST_DURATION_SEC = 0.4;

var SPARKLES_DENSITY_IDLE = 0.0;
var SPARKLES_DENSITY_ACTIVE = 0.18;
var SPARKLES_FADE_TIME_SEC = 1.0;
var SPARKLES_BRIGHTNESS_IDLE = 0.0;
var SPARKLES_BRIGHTNESS_ACTIVE = 0.6;
var SPARKLES_SPEED_IDLE = 0.02;
var SPARKLES_SPEED_ACTIVE = 0.18;
var SPARKLES_ROTATION_SPEED_IDLE = 0.02;
var SPARKLES_ROTATION_SPEED_ACTIVE = 0.08;
var SPARKLES_SCALE_IDLE = 0.22;
var SPARKLES_SCALE_ACTIVE = 0.34;
var SPARKLES_COLOR = new vec3(1.0, 0.98, 0.95); // soft warm pearl

var USE_HINTS = true;

// Internal animation state
var isSmiling = false;
var timeAccum = 0.0;

// Aura/shimmer emulation via sparkles parameters tween state
var sparklesTweenState = {
    density: SPARKLES_DENSITY_IDLE,
    brightness: SPARKLES_BRIGHTNESS_IDLE,
    speed: SPARKLES_SPEED_IDLE,
    rotation: SPARKLES_ROTATION_SPEED_IDLE,
    scale: SPARKLES_SCALE_IDLE
};

// Since StickerOnFace has no transform APIs, we emulate idle/flap via periodic scale modulation.
// We must not set any non-dynamic properties except .enabled initial states.
script.butterfly_sparkles.enabled = false; // start hidden until needed

// Respect hint preference
script.face_events.enableHint = USE_HINTS;

// Helper: apply sparkles state to block
function applySparklesState() {
    script.butterfly_sparkles.sparklesDensity = sparklesTweenState.density;
    script.butterfly_sparkles.brightness = sparklesTweenState.brightness;
    script.butterfly_sparkles.speed = sparklesTweenState.speed;
    script.butterfly_sparkles.rotationSpeed = sparklesTweenState.rotation;
    script.butterfly_sparkles.scale = sparklesTweenState.scale;
    script.butterfly_sparkles.color = SPARKLES_COLOR;
    // Keep sparkles behind user for subtle aura
    script.butterfly_sparkles.segmentationMode = 2; // Background Only
}

// Tweens for sparkles
var sparklesInTween = null;
var sparklesOutTween = null;

function startSparkles() {
    script.butterfly_sparkles.enabled = true;
    if (sparklesOutTween && sparklesOutTween.isPlaying()) {
        sparklesOutTween.stop();
    }
    sparklesInTween = new TWEEN.Tween(sparklesTweenState)
        .to({
            density: SPARKLES_DENSITY_ACTIVE,
            brightness: SPARKLES_BRIGHTNESS_ACTIVE,
            speed: SPARKLES_SPEED_ACTIVE,
            rotation: SPARKLES_ROTATION_SPEED_ACTIVE,
            scale: SPARKLES_SCALE_ACTIVE
        }, 250)
        .easing(TWEEN.Easing.Cubic.Out)
        .onUpdate(applySparklesState)
        .start();
}

function stopSparkles() {
    if (sparklesInTween && sparklesInTween.isPlaying()) {
        sparklesInTween.stop();
    }
    sparklesOutTween = new TWEEN.Tween(sparklesTweenState)
        .to({
            density: SPARKLES_DENSITY_IDLE,
            brightness: SPARKLES_BRIGHTNESS_IDLE,
            speed: SPARKLES_SPEED_IDLE,
            rotation: SPARKLES_ROTATION_SPEED_IDLE,
            scale: SPARKLES_SCALE_IDLE
        }, SPARKLES_FADE_TIME_SEC * 1000)
        .easing(TWEEN.Easing.Cubic.Out)
        .onUpdate(applySparklesState)
        .onComplete(function () {
            script.butterfly_sparkles.enabled = false;
        })
        .start();
}

// Idle vs flap animation envelopes
var currentPeriod = IDLE_BREATH_PERIOD_SEC;
var currentScaleMin = IDLE_BREATH_SCALE_MIN;
var currentScaleMax = IDLE_BREATH_SCALE_MAX;
var currentRotDeg = IDLE_ROTATION_DEG;

// Smooth transition timers
var transitioningToRest = false;
var transitionTimer = 0.0;

function setIdleEnvelope() {
    currentPeriod = IDLE_BREATH_PERIOD_SEC;
    currentScaleMin = IDLE_BREATH_SCALE_MIN;
    currentScaleMax = IDLE_BREATH_SCALE_MAX;
    currentRotDeg = IDLE_ROTATION_DEG;
}

function setFlapEnvelope() {
    currentPeriod = FLAP_PERIOD_SEC;
    currentScaleMin = FLAP_SCALE_MIN;
    currentScaleMax = FLAP_SCALE_MAX;
    currentRotDeg = FLAP_ROTATION_DEG;
}

// Since StickerOnFace does not expose per-frame transform, we rely on scale to convey motion.
// We'll modulate both cheek stickers equally.
function applyButterflyScale(scaleValue) {
    script.butterfly_left_cheek.scale = scaleValue;
    script.butterfly_right_cheek.scale = scaleValue;
}

// Lightweight return-to-rest easing via temporary period/amp blend
function beginReturnToRest() {
    transitioningToRest = true;
    transitionTimer = 0.0;
}

// Update loop
var updateEvent = script.createEvent("UpdateEvent");
updateEvent.bind(function () {
    var dt = getDeltaTime();
    timeAccum += dt;

    // Transition easing when smile finished
    if (transitioningToRest) {
        transitionTimer += dt;
        var t = MathUtils.clamp(transitionTimer / RETURN_TO_REST_DURATION_SEC, 0.0, 1.0);
        // Ease: Cubic out
        var ease = 1 - Math.pow(1 - t, 3);
        // Blend current flap envelope back to idle
        var period = MathUtils.lerp(FLAP_PERIOD_SEC, IDLE_BREATH_PERIOD_SEC, ease);
        var sMin = MathUtils.lerp(FLAP_SCALE_MIN, IDLE_BREATH_SCALE_MIN, ease);
        var sMax = MathUtils.lerp(FLAP_SCALE_MAX, IDLE_BREATH_SCALE_MAX, ease);
        var rot = MathUtils.lerp(FLAP_ROTATION_DEG, IDLE_ROTATION_DEG, ease);

        var phase = (timeAccum % period) / period; // 0..1
        var sinVal = Math.sin(phase * Math.PI * 2.0) * 0.5 + 0.5; // 0..1
        var scaleNow = MathUtils.lerp(sMin, sMax, sinVal);
        applyButterflyScale(scaleNow);
        // Rotation is conceptual; StickerOnFace lacks rotation API, so we keep motion purely via scale.

        if (t >= 1.0) {
            transitioningToRest = false;
            setIdleEnvelope();
        }
        return;
    }

    // Normal envelope
    var phase = (timeAccum % currentPeriod) / currentPeriod; // 0..1
    var sinVal = Math.sin(phase * Math.PI * 2.0) * 0.5 + 0.5; // 0..1
    var scaleNow = MathUtils.lerp(currentScaleMin, currentScaleMax, sinVal);
    applyButterflyScale(scaleNow);
});

// Face events: smile gating
script.face_events.onSmileStarted.add(function () {
    if (isSmiling) {
        return;
    }
    isSmiling = true;
    transitioningToRest = false;
    setFlapEnvelope();
    startSparkles();
});

script.face_events.onSmileFinished.add(function () {
    if (!isSmiling) {
        return;
    }
    isSmiling = false;
    beginReturnToRest();
    stopSparkles();
});

// Face presence: ensure idle state when face found/lost
script.face_events.onFaceFound.add(function () {
    // Activate idle visuals
    setIdleEnvelope();
    applyButterflyScale(1.0);
});

script.face_events.onFaceLost.add(function () {
    // Stop sparkles and reset state
    isSmiling = false;
    transitioningToRest = false;
    setIdleEnvelope();
    applyButterflyScale(1.0);
    stopSparkles();
});

// Initialize on start
var onStart = script.createEvent("OnStartEvent");
onStart.bind(function () {
    // Beauty blocks: we rely on designer-set defaults; no static property changes here.
    // Ensure butterflies are visible at rest
    applyButterflyScale(1.0);

    // Prepare sparkles baseline
    applySparklesState();
});

} catch(e) {
  print("error in controller");
  print(e);
}
