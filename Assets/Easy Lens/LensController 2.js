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

// Face-size aware placement/scale tunables
var TARGET_FACE_WIDTH_PORTION_MIN = 0.08; // 8%
var TARGET_FACE_WIDTH_PORTION_MAX = 0.12; // 12%
var BUTTERFLY_MIN_SCALE = 0.06; // safety clamp for smallest faces
var BUTTERFLY_MAX_SCALE = 0.22; // safety clamp to keep premium small size
var PLACEMENT_DOWN_OFFSET_CM = 2.3; // desired 2–3 cm below outer eye
var PLACEMENT_OUT_OFFSET_CM = 1.2; // slight outward from eye corner
var SAFE_MARGIN_SCREEN = 0.03; // keep away from eyes/nose/lips in screen units
var DAMPING_SECONDS = 0.18; // smoothing for scale/placement updates
var CM_TO_SCREEN_APPROX = 0.015; // heuristic: 1.5% of screen per cm near face center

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

// Internal smoothed targets for placement and scale
var leftTargetScale = 0.1;
var rightTargetScale = 0.1;
var smoothedLeftScale = leftTargetScale;
var smoothedRightScale = rightTargetScale;

// Helper: convert cm offsets to screen units (approx heuristic)
function cmToScreen(cm) { return cm * CM_TO_SCREEN_APPROX; }

// Position helpers: we only have attachmentPoint strings; choose cheeks and rely on block tracking.
// We will not change attachmentPoint here because blocks are authored for cheeks already.

function updatePlacementAndScale(dt) {
    var le = script.face_events.getLeftEyePosition2D && script.face_events.getLeftEyePosition2D();
    var re = script.face_events.getRightEyePosition2D && script.face_events.getRightEyePosition2D();
    if (!le || !re) {
        return;
    }

    // Approx face width using inter-ocular distance scaled by 2.2 (approx face width vs eye distance)
    var eyeDist = le.distance(re);
    var approxFaceWidth = MathUtils.clamp(eyeDist * 2.2, 0.15, 0.9);

    // Target sticker size within 8–12% of face width
    var desiredPortion = MathUtils.lerp(TARGET_FACE_WIDTH_PORTION_MIN, TARGET_FACE_WIDTH_PORTION_MAX, 0.5);
    var targetScale = MathUtils.clamp(approxFaceWidth * desiredPortion, BUTTERFLY_MIN_SCALE, BUTTERFLY_MAX_SCALE);

    leftTargetScale = targetScale;
    rightTargetScale = targetScale;

    // Compute outward direction from head center to eyes to decide lateral offset sign
    var head = script.face_events.getHeadCenterPosition2D && script.face_events.getHeadCenterPosition2D();
    // Fallback center if null
    if (!head) { head = new vec2(0.5, 0.45); }

    // Offsets: down and outward relative to each eye outer corner approximation
    // Approx outer corners as eye positions shifted outward along horizontal from head center
    var outwardLeft = new vec2(-1.0, 0.0); // left side
    var outwardRight = new vec2(1.0, 0.0); // right side
    var down = new vec2(0.0, cmToScreen(PLACEMENT_DOWN_OFFSET_CM));
    var outL = new vec2(cmToScreen(PLACEMENT_OUT_OFFSET_CM), 0.0);

    // We cannot set explicit 2D positions on StickerOnFace; placement authored on cheeks covers this.
    // To enforce safety against eyes/nose/lips coverage, we modulate scale down slightly if too close.
    var nose = script.face_events.getNosePosition2D && script.face_events.getNosePosition2D();
    var mouth = script.face_events.getMouthPosition2D && script.face_events.getMouthPosition2D();

    // Check distances in screen space for simple safety scaling
    function safetyFactor(cheekRef) {
        var f = 1.0;
        if (nose) { f = Math.min(f, MathUtils.clamp((cheekRef.distance(nose) - SAFE_MARGIN_SCREEN) / SAFE_MARGIN_SCREEN, 0.7, 1.0)); }
        if (mouth) { f = Math.min(f, MathUtils.clamp((cheekRef.distance(mouth) - SAFE_MARGIN_SCREEN) / SAFE_MARGIN_SCREEN, 0.7, 1.0)); }
        return f;
    }

    var leftRef = le.add(outwardLeft.uniformScale(cmToScreen(PLACEMENT_OUT_OFFSET_CM))).add(down);
    var rightRef = re.add(outwardRight.uniformScale(cmToScreen(PLACEMENT_OUT_OFFSET_CM))).add(down);

    var safetyL = safetyFactor(leftRef);
    var safetyR = safetyFactor(rightRef);

    leftTargetScale *= safetyL;
    rightTargetScale *= safetyR;

    // Dampen scale for stability
    var k = MathUtils.clamp(dt / Math.max(DAMPING_SECONDS, 0.0001), 0.0, 1.0);
    smoothedLeftScale = MathUtils.lerp(smoothedLeftScale, leftTargetScale, k);
    smoothedRightScale = MathUtils.lerp(smoothedRightScale, rightTargetScale, k);
}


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
// We'll modulate breath/flap on top of smoothed face-size scale, per side for symmetry.
function applyButterflyScale(modScale) {
    script.butterfly_left_cheek.scale = MathUtils.clamp(smoothedLeftScale * modScale, BUTTERFLY_MIN_SCALE, BUTTERFLY_MAX_SCALE);
    script.butterfly_right_cheek.scale = MathUtils.clamp(smoothedRightScale * modScale, BUTTERFLY_MIN_SCALE, BUTTERFLY_MAX_SCALE);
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

    // Continuously update face-size aware placement/scale smoothing
    updatePlacementAndScale(dt);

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
