// city.js - Phong Lighting City (WebGL 1.0)
// 구성: 전역 변수 -> 데이터 생성 함수 -> init() -> render() -> 이벤트 함수 -> 고르기(picking) 함수
"use strict";

// ================================================================ 전역 변수
var gl, canvas;
var progVertex, progFragment, progUnlit;      // 정점 조명(flat/per-vertex), 단편 조명, 고정색
var loc = { v: {}, f: {}, u: {} };            // 프로그램별 uniform 위치
var ui = {};

var cam = { radius: 48, theta: 38, phi: 32 };         // 카메라 위치 지정 (구면 좌표)
var CAM_DEFAULT = { radius: 48, theta: 38, phi: 32 };
var camTarget = [0, 2, 0];
var useOrtho = false;                                 // 투영 방식 (false: 원근, true: 직교)
var viewM = identity(), projM = identity();
var lastTime = 0, fpsTime = 0, fpsCount = 0;

var hour = 14;                                        // 시간 (0~24)
var playing = true, animTime = 0;
var selectedId = -1;

var CITY = { grid: 6, spacing: 4, ground: 44, lampH: 2.6 };
var buildings = [], cars = [], clouds = [], lamps = [];
var geo = {};                                         // GPU 에 올린 형상: cube, cube1, ground, sphere, windows
var pickFBO = null, pickSize = [0, 0];

// 재질 프리셋 (반짝임 계수 alpha: 금속 100~200, 플라스틱 5~10 은 강의 기준)
var PRESETS = {
    concrete: { name: "콘크리트", shin: 8 },
    glass:    { name: "유리",     shin: 70 },
    metal:    { name: "금속",     shin: 150 }
};

window.requestAnimFrame = window.requestAnimationFrame || function (f) { setTimeout(f, 16); };

// ================================================================ 데이터 생성 함수
function mulberry32(a) {                              // 항상 같은 도시가 나오도록 하는 난수
    return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        var t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

// 사각형 면 하나를 N x N 격자로 나눠 삼각형을 out 에 추가한다.
// 정점 하나 = [위치 xyz, 법선 xyz, 삼각형 중심 xyz] (9 float)
function addGridFace(out, p0, u, v, n, N) {
    function P(i, j) {
        return [p0[0] + u[0] * i / N + v[0] * j / N,
                p0[1] + u[1] * i / N + v[1] * j / N,
                p0[2] + u[2] * i / N + v[2] * j / N];
    }
    function tri(a, b, c) {
        var cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
        [a, b, c].forEach(function (q) { out.push(q[0], q[1], q[2], n[0], n[1], n[2], cx, cy, cz); });
    }
    for (var i = 0; i < N; i++) for (var j = 0; j < N; j++) {
        var a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
        tri(a, b, c); tri(a, c, d);
    }
}

// 단위 큐브 [-0.5, 0.5]^3 : 면마다 정점을 따로 만들어 면 법선을 지정 (N=1 이면 6면 x 2삼각형 x 3정점 = 36개)
function makeCube(N) {
    var out = [];
    var faces = [   // [시작점, u축, v축, 법선]  (바깥에서 볼 때 반시계)
        [[-.5, -.5,  .5], [1, 0, 0], [0, 1, 0], [0, 0, 1]],     // +z
        [[ .5, -.5, -.5], [-1, 0, 0], [0, 1, 0], [0, 0, -1]],   // -z
        [[ .5, -.5,  .5], [0, 0, -1], [0, 1, 0], [1, 0, 0]],    // +x
        [[-.5, -.5, -.5], [0, 0, 1], [0, 1, 0], [-1, 0, 0]],    // -x
        [[-.5,  .5,  .5], [1, 0, 0], [0, 0, -1], [0, 1, 0]],    // +y (윗면)
        [[-.5, -.5, -.5], [1, 0, 0], [0, 0, 1], [0, -1, 0]]     // -y
    ];
    faces.forEach(function (f) { addGridFace(out, f[0], f[1], f[2], f[3], N); });
    return out;
}

function makeGround(N) {                              // y = 0 평면 [-0.5, 0.5]^2 (크기는 모델 행렬로 키운다)
    var out = [];
    addGridFace(out, [-.5, 0, .5], [1, 0, 0], [0, 0, -1], [0, 1, 0], N);
    return out;
}

function makeSphere(nLat, nLon) {                     // 가로등 전구용 단위 구
    var out = [];
    function P(i, j) {
        var th = Math.PI * i / nLat, ph = 2 * Math.PI * j / nLon;
        return [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
    }
    for (var i = 0; i < nLat; i++) for (var j = 0; j < nLon; j++) {
        var a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
        [[a, b, c], [a, c, d]].forEach(function (t) {
            t.forEach(function (q) { out.push(q[0], q[1], q[2], q[0], q[1], q[2], q[0], q[1], q[2]); });
        });
    }
    return out;
}

// 건물 배치: 6 x 6 격자, 높이·색·재질이 서로 다른 건물 36개
function makeCity() {
    var rng = mulberry32(20261108);
    var palette = [[.80, .78, .72], [.70, .72, .75], [.78, .62, .52], [.62, .66, .70],
                   [.85, .83, .78], [.55, .58, .62], [.75, .70, .60]];
    buildings = [];
    for (var i = 0; i < CITY.grid; i++) for (var j = 0; j < CITY.grid; j++) {
        var x = (i - (CITY.grid - 1) / 2) * CITY.spacing;
        var z = (j - (CITY.grid - 1) / 2) * CITY.spacing;
        var dist = Math.sqrt(x * x + z * z);
        var r = rng();
        var preset = r < 0.55 ? "concrete" : (r < 0.78 ? "glass" : "metal");
        buildings.push({
            id: buildings.length, x: x, z: z,
            w: 2.0 + rng() * 0.8, d: 2.0 + rng() * 0.8,
            h: 1.5 + rng() * 3.0 + Math.max(0, 1 - dist / 14) * 4.0,
            color: palette[Math.floor(rng() * palette.length)],
            preset: preset, shin: PRESETS[preset].shin
        });
    }
    // 가로등: 도로 교차점 8곳 (건물이 없는 곳)
    lamps = [[4, 4], [-4, 4], [4, -4], [-4, -4], [0, 8], [0, -8], [8, 0], [-8, 0]]
        .map(function (p) { return [p[0], CITY.lampH, p[1]]; });
    // 자동차: 도로를 따라 움직이는 작은 큐브 2개(몸체 + 지붕)
    var streets = [-8, -4, 0, 4, 8];
    cars = [];
    for (var k = 0; k < 8; k++) {
        var alongX = k % 2 === 0;
        cars.push({ alongX: alongX, line: streets[(k * 2 + 1) % 5] + (k % 3 === 0 ? 0.25 : -0.25),
                    pos: -12 + rng() * 24, dir: k % 4 < 2 ? 1 : -1, speed: 2.0 + rng() * 2.0,
                    color: [[.85, .15, .12], [.15, .35, .8], [.9, .75, .15], [.2, .65, .35]][k % 4] });
    }
    // 구름: 작은 큐브 3개를 묶은 덩어리
    clouds = [];
    for (var c = 0; c < 5; c++) clouds.push({ x: -26 + c * 13, y: 11 + rng() * 3, z: -16 + rng() * 32, speed: 0.8 + rng() * 0.6 });
}

// 창문: 건물 벽면에 붙인 작은 사각형들을 한 버퍼에 모은다 (정점 = x, y, z, 켜짐 여부)
function makeWindows() {
    var rng = mulberry32(77), out = [];
    function quad(cx, cy, cz, ax, az, on) {          // (cx,cy,cz) 중심, 벽 방향 (ax,az), 가로 0.30 x 세로 0.38
        var hw = 0.15, hh = 0.19;
        var p = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(function (s) {
            return [cx + ax * s[0], cy + s[1], cz + az * s[0]];
        });
        [0, 1, 2, 0, 2, 3].forEach(function (i) { out.push(p[i][0], p[i][1], p[i][2], on); });
    }
    buildings.forEach(function (b) {
        var rows = Math.floor((b.h - 0.6) / 0.75);
        var sides = [   // [벽 방향 ax,az, 벽 폭, 법선 nx,nz, 벽 중심 이동량]
            [1, 0, b.w, 0, 1, b.d / 2 + 0.01], [1, 0, b.w, 0, -1, b.d / 2 + 0.01],
            [0, 1, b.d, 1, 0, b.w / 2 + 0.01], [0, 1, b.d, -1, 0, b.w / 2 + 0.01]];
        sides.forEach(function (s) {
            var cols = Math.floor((s[2] - 0.3) / 0.62);
            for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
                var off = (c - (cols - 1) / 2) * 0.62;
                quad(b.x + s[0] * off + s[3] * s[5], 0.7 + r * 0.75, b.z + s[1] * off + s[4] * s[5],
                     s[0], s[1], rng() < 0.55 ? 1 : 0);
            }
        });
    });
    return out;
}

// ================================================================ GPU 전송
function uploadGeo(name, data, stride) {
    if (geo[name] && geo[name].buffer) gl.deleteBuffer(geo[name].buffer);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);   // 1회 전송, 이후 계속 재사용
    geo[name] = { buffer: buf, count: data.length / stride, stride: stride * 4 };
}

function rebuildDivided() {                           // 분할 수 N 이 바뀔 때 호출
    var N = parseInt(ui.div.value, 10);
    uploadGeo("cube", makeCube(N), 9);
    uploadGeo("ground", makeGround(N * 4), 9);        // 바닥은 훨씬 넓으므로 4배 촘촘하게
}

// attribute 번호는 모든 프로그램에서 같게 고정한다: 0 위치, 1 법선, 2 면 중심, 3 창문 켜짐
function bindGeo(g, kind) {
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buffer);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, g.stride, 0);
    gl.enableVertexAttribArray(0);
    if (kind === "lit") {                             // 조명 계산에 쓰는 형상 (법선, 면 중심 포함)
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, g.stride, 12); gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, g.stride, 24); gl.enableVertexAttribArray(2);
        gl.disableVertexAttribArray(3); gl.vertexAttrib1f(3, 1.0);
    } else if (kind === "window") {                   // 위치 + 켜짐 여부
        gl.vertexAttribPointer(3, 1, gl.FLOAT, false, g.stride, 12); gl.enableVertexAttribArray(3);
        gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
    } else {                                          // "plain": 위치만 사용 (고르기, 가로등 구)
        gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
        gl.disableVertexAttribArray(3); gl.vertexAttrib1f(3, 1.0);
    }
}

// ================================================================ shader 준비
function shaderSource(id) {                           // //#include phong-common 자리에 공통 코드를 끼워 넣는다
    var src = document.getElementById(id).text;
    return src.replace("//#include phong-common", document.getElementById("phong-common").text);
}
function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
}
function makeProgram(vsId, fsId) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, shaderSource(vsId)));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, shaderSource(fsId)));
    gl.bindAttribLocation(p, 0, "vPosition");
    gl.bindAttribLocation(p, 1, "vNormal");
    gl.bindAttribLocation(p, 2, "vCenter");
    gl.bindAttribLocation(p, 3, "vOn");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
}
function findUniforms(p, names) {
    var o = {};
    names.forEach(function (n) { o[n] = gl.getUniformLocation(p, n); });
    return o;
}

// ================================================================ init()
window.onload = function () {
    canvas = document.getElementById("gl-canvas");
    gl = canvas.getContext("webgl", { antialias: true }) || canvas.getContext("experimental-webgl", { antialias: true });
    if (!gl) { document.getElementById("status").textContent = "WebGL isn't available"; return; }
    try { init(); } catch (e) {
        document.getElementById("status").textContent = "초기화 오류: " + e.message;
        throw e;
    }
    document.getElementById("status").style.display = "none";
    window.__cityReady = true;
    requestAnimFrame(render);
};

function init() {
    ["shading", "model", "amb", "dif", "spe", "shin", "div", "pConcrete", "pGlass", "pMetal", "lightType",
     "time", "power", "timeAuto", "speed", "play", "proj", "reset"].forEach(function (id) { ui[id] = document.getElementById(id); });

    // 1. 데이터 생성
    makeCity();

    // 2. WebGL 설정
    resize();
    gl.enable(gl.DEPTH_TEST);                         // z-buffer 은면 제거

    // 3. shader 준비 (모드별 프로그램: gl.useProgram 으로 교체)
    progVertex = makeProgram("vs-vertex", "fs-vertex");
    progFragment = makeProgram("vs-fragment", "fs-fragment");
    progUnlit = makeProgram("vs-unlit", "fs-unlit");
    var common = ["modelView", "projection", "uSunDir", "uSunColor", "uLampPos[0]", "uLampColor", "uLampCount",
                  "uAmbientColor", "uAmbientOn", "uDiffuseOn", "uSpecularOn", "uBase", "uSpec", "uShin", "uHighlight"];
    loc.v = findUniforms(progVertex, common.concat(["uFlat"]));
    loc.f = findUniforms(progFragment, common);
    loc.u = findUniforms(progUnlit, ["modelView", "projection", "uMode", "uColor", "uDayColor", "uLitColor", "uNight"]);

    // 4. 데이터를 GPU 로 전송
    rebuildDivided();
    uploadGeo("cube1", makeCube(1), 9);               // 고르기 전용 (분할 없는 큐브)
    uploadGeo("sphere", makeSphere(10, 16), 9);
    uploadGeo("windows", makeWindows(), 4);

    // 5. 이벤트 리스너 등록
    bindEvents();
    syncTarget();
}

// ================================================================ 카메라
function cameraEye() {
    var th = radians(cam.theta), ph = radians(cam.phi);
    return [camTarget[0] + cam.radius * Math.cos(ph) * Math.sin(th),
            camTarget[1] + cam.radius * Math.sin(ph),
            camTarget[2] + cam.radius * Math.cos(ph) * Math.cos(th)];
}
function updateCamera() {
    var aspect = canvas.width / canvas.height;
    viewM = lookAt(cameraEye(), camTarget, [0, 1, 0]);                       // 카메라 위치 지정 -> 모델-뷰 행렬
    if (useOrtho) {                                                          // 직교 투영: 보이는 크기를 원근과 비슷하게
        var hh = cam.radius * Math.tan(radians(45) / 2), ww = hh * aspect;
        projM = ortho(-ww, ww, -hh, hh, 0.1, 300);
    } else {
        projM = perspective(45, aspect, 0.1, 300);
    }
}

// ================================================================ 시간 -> 광원·하늘
function smoothstep(a, b, x) { var t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
function mix3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

function computeLighting() {
    var th = (hour - 6) / 12 * Math.PI;               // 6시 동쪽 지평선, 12시 정오, 18시 서쪽 지평선
    var elev = Math.sin(th);                          // 태양 고도 (음수면 지평선 아래)
    var power = parseFloat(ui.power.value);
    var type = ui.lightType.value;
    var dayF = smoothstep(-0.05, 0.35, elev);
    var night = 1 - smoothstep(0.0, 0.25, elev);

    var sunI = smoothstep(0.0, 0.3, elev), lampI = night;
    var dir = [Math.cos(th), elev, 0.35];
    if (type === "dir") { sunI = Math.max(sunI, 0.75); lampI = 0; dir[1] = Math.max(dir[1], 0.3); }
    if (type === "point") { sunI = 0; lampI = 1.6; }
    var sunCol = mix3([1.0, 0.55, 0.30], [1.0, 0.96, 0.88], smoothstep(0.05, 0.5, Math.max(elev, 0.05)));
    var sky = mix3([0.02, 0.03, 0.08], [0.53, 0.78, 0.96], dayF);
    var dusk = Math.exp(-Math.pow(elev / 0.2, 2));
    sky = mix3(sky, [0.95, 0.55, 0.35], dusk * 0.55);
    var amb = mix3([0.07, 0.08, 0.14], [0.36, 0.40, 0.46], dayF);
    if (type === "point") amb = [amb[0] * 0.5, amb[1] * 0.5, amb[2] * 0.5];
    return {
        elev: elev, night: type === "point" ? 1 : (type === "dir" ? 0 : night), dayF: dayF,
        sunDir: normalize(dir),
        sunColor: sunCol.map(function (c) { return c * sunI * power * 1.05; }),
        lampColor: [1.0, 0.82, 0.55].map(function (c) { return c * lampI * power * 1.6; }),
        lampOn: lampI,
        ambient: amb, sky: sky
    };
}

// ================================================================ 재질
function materialOf(b) {
    var p = b.preset, c = b.color;
    if (p === "glass") return { base: [c[0] * 0.30 + 0.12, c[1] * 0.35 + 0.28, c[2] * 0.40 + 0.36], spec: [0.90, 0.92, 0.95] };
    if (p === "metal") return { base: [c[0] * 0.55, c[1] * 0.55, c[2] * 0.60], spec: [0.5 + c[0] * 0.45, 0.5 + c[1] * 0.45, 0.5 + c[2] * 0.45] };
    return { base: c, spec: [0.12, 0.12, 0.12] };      // 콘크리트
}
function setMaterial(L, m, shin, highlight) {
    gl.uniform3fv(L.uBase, m.base);
    gl.uniform3fv(L.uSpec, m.spec);
    gl.uniform1f(L.uShin, shin);
    gl.uniform1f(L.uHighlight, highlight ? 1.0 : 0.0);
}

// ================================================================ render()
function drawLit(L, g, model, mat, shin, highlight) {
    gl.uniformMatrix4fv(L.modelView, false, flatten(mult(viewM, model)));   // M = T · S 를 곱한 모델-뷰
    setMaterial(L, mat, shin, highlight);
    gl.drawArrays(gl.TRIANGLES, 0, g.count);
}

function render(now) {
    var dt = lastTime ? Math.min((now - lastTime) / 1000, 0.1) : 0;
    lastTime = now;
    fpsCount++; fpsTime += dt;
    if (fpsTime >= 1) { document.title = "Phong Lighting City - " + Math.round(fpsCount / fpsTime) + " FPS"; fpsCount = 0; fpsTime = 0; }

    // 시간, 애니메이션 값 갱신
    var spd = parseFloat(ui.speed.value);
    if (playing) animTime += dt * spd;
    if (ui.timeAuto.checked) {
        hour = (hour + dt * 0.8 * Math.max(spd, 0.1)) % 24;
        ui.time.value = hour; showVal("timeV", Math.floor(hour) + "시");
    } else hour = parseFloat(ui.time.value);

    var lt = computeLighting();
    gl.clearColor(lt.sky[0], lt.sky[1], lt.sky[2], 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    updateCamera();

    // 셰이딩 방식에 맞는 프로그램 선택
    var mode = ui.shading.value;
    var prog = mode === "fragment" ? progFragment : progVertex;
    var L = mode === "fragment" ? loc.f : loc.v;
    gl.useProgram(prog);

    // 공통 uniform 전송: 행렬, 광원, 퐁 모델 요소
    gl.uniformMatrix4fv(L.projection, false, flatten(projM));
    if (mode !== "fragment") gl.uniform1f(L.uFlat, mode === "flat" ? 1.0 : 0.0);
    gl.uniform4fv(L.uSunDir, mulMV(viewM, [lt.sunDir[0], lt.sunDir[1], lt.sunDir[2], 0.0]));   // w = 0: 원거리 광원
    gl.uniform3fv(L.uSunColor, lt.sunColor);
    var lampEye = [];
    lamps.forEach(function (p) { lampEye.push.apply(lampEye, mulMV(viewM, [p[0], p[1], p[2], 1.0])); });   // w = 1: 점 광원
    gl.uniform4fv(L["uLampPos[0]"], new Float32Array(lampEye));
    gl.uniform3fv(L.uLampColor, lt.lampColor);
    gl.uniform1i(L.uLampCount, lamps.length);
    gl.uniform3fv(L.uAmbientColor, lt.ambient);
    gl.uniform1f(L.uAmbientOn, ui.amb.checked ? 1.0 : 0.0);
    gl.uniform1f(L.uDiffuseOn, ui.dif.checked ? 1.0 : 0.0);
    gl.uniform1f(L.uSpecularOn, ui.spe.checked ? 1.0 : 0.0);

    // 바닥
    bindGeo(geo.ground, "lit");
    drawLit(L, geo.ground, mult(translate(0, 0, 0), scaleM(CITY.ground, 1, CITY.ground)),
            { base: [0.30, 0.32, 0.34], spec: [0.30, 0.30, 0.30] }, 25, false);

    // 건물: 단위 큐브 하나를 모든 건물이 공유하고, 건물마다 모델 행렬 M = T · S 와 물질만 바꿔 그린다
    bindGeo(geo.cube, "lit");
    buildings.forEach(function (b) {
        var M = mult(translate(b.x, b.h / 2, b.z), scaleM(b.w, b.h, b.d));
        drawLit(L, geo.cube, M, materialOf(b), b.shin, b.id === selectedId);
    });

    // 가로등 기둥, 자동차, 구름 (같은 큐브를 재사용)
    var pole = { base: [0.2, 0.2, 0.22], spec: [0.3, 0.3, 0.3] };
    lamps.forEach(function (p) {
        drawLit(L, geo.cube, mult(translate(p[0], p[1] / 2, p[2]), scaleM(0.12, p[1], 0.12)), pole, 40, false);
    });
    cars.forEach(function (c) {
        var t = ((c.pos + 13 + c.dir * c.speed * animTime) % 26 + 26) % 26 - 13;
        var x = c.alongX ? t : c.line, z = c.alongX ? c.line : t;
        var sx = c.alongX ? 1.0 : 0.5, sz = c.alongX ? 0.5 : 1.0;
        var paint = { base: c.color, spec: [0.7, 0.7, 0.7] };
        drawLit(L, geo.cube, mult(translate(x, 0.25, z), scaleM(sx, 0.35, sz)), paint, 80, false);
        drawLit(L, geo.cube, mult(translate(x, 0.55, z), scaleM(sx * 0.5, 0.28, sz * 0.5)), paint, 80, false);
    });
    var cloudMat = { base: [0.95, 0.95, 0.97], spec: [0.05, 0.05, 0.05] };
    clouds.forEach(function (c) {
        var x = (((c.x + 30 + c.speed * animTime * 2.0) % 60) + 60) % 60 - 30;
        [[0, 0, 0, 4.0, 1.0, 2.4], [1.6, 0.5, 0.3, 2.6, 1.0, 2.0], [-1.7, 0.3, -0.2, 2.4, 0.8, 1.8]].forEach(function (p) {
            drawLit(L, geo.cube, mult(translate(x + p[0], c.y + p[1], c.z + p[2]), scaleM(p[3], p[4], p[5])), cloudMat, 5, false);
        });
    });

    // 조명 계산 없이 고정색으로 출력: 창문, 가로등 구
    gl.useProgram(progUnlit);
    var U = loc.u;
    gl.uniformMatrix4fv(U.projection, false, flatten(projM));
    gl.uniformMatrix4fv(U.modelView, false, flatten(viewM));
    gl.uniform1f(U.uMode, 1.0);
    var dayWin = 0.45 + 0.55 * lt.dayF;
    gl.uniform3fv(U.uDayColor, [0.20 * dayWin, 0.28 * dayWin, 0.38 * dayWin]);
    gl.uniform3fv(U.uLitColor, [1.0, 0.85, 0.50]);
    gl.uniform1f(U.uNight, lt.night);
    bindGeo(geo.windows, "window");
    gl.drawArrays(gl.TRIANGLES, 0, geo.windows.count);

    gl.uniform1f(U.uMode, 0.0);
    gl.uniform3fv(U.uColor, mix3([0.55, 0.50, 0.38], [1.0, 0.92, 0.60], lt.lampOn > 1 ? 1 : lt.lampOn));
    bindGeo(geo.sphere, "plain");
    lamps.forEach(function (p) {
        gl.uniformMatrix4fv(U.modelView, false, flatten(mult(viewM, mult(translate(p[0], p[1] + 0.2, p[2]), scaleM(0.22, 0.22, 0.22)))));
        gl.drawArrays(gl.TRIANGLES, 0, geo.sphere.count);
    });

    requestAnimFrame(render);                         // 다음 프레임 예약 (즉시 재귀 호출이 아님)
}

function scaleM(x, y, z) { var m = identity(); m[0][0] = x; m[1][1] = y; m[2][2] = z; return m; }

// ================================================================ 이벤트 함수
function showVal(id, text) { document.getElementById(id).textContent = text; }

function syncTarget() {                               // 재질 프리셋이 적용될 대상 표시, α 슬라이더 값 동기화
    document.getElementById("target").textContent = selectedId < 0 ? "(전체 건물)" : "(건물 #" + selectedId + ")";
    if (selectedId >= 0) { ui.shin.value = buildings[selectedId].shin; showVal("shinV", buildings[selectedId].shin); }
}

function applyPreset(name) {
    var targets = selectedId < 0 ? buildings : [buildings[selectedId]];
    targets.forEach(function (b) { b.preset = name; b.shin = PRESETS[name].shin; });
    ui.shin.value = PRESETS[name].shin; showVal("shinV", PRESETS[name].shin);
    updateInfo();
}

function updateInfo() {
    var el = document.getElementById("info");
    if (selectedId < 0) { el.textContent = "건물을 클릭하면 정보가 표시됩니다."; return; }
    var b = buildings[selectedId];
    el.innerHTML = "선택: <b>건물 #" + b.id + "</b> · 높이 " + b.h.toFixed(1) + " · 폭×깊이 " + b.w.toFixed(1) + "×" +
        b.d.toFixed(1) + "<br>재질 <b>" + PRESETS[b.preset].name + "</b> · 반짝임 α = " + b.shin;
}

function setShading(v) { ui.shading.value = v; }

function setModelFromChecks() {
    var a = ui.amb.checked, d = ui.dif.checked, s = ui.spe.checked;
    ui.model.value = (a && !d && !s) ? "amb" : (a && d && !s) ? "lambert" : (a && d && s) ? "phong" : "custom";
}

function bindEvents() {
    ui.shading.onchange = function () {};
    ui.model.onchange = function () {
        var m = ui.model.value;
        ui.amb.checked = true; ui.dif.checked = (m !== "amb"); ui.spe.checked = (m === "phong");
    };
    ui.amb.onchange = ui.dif.onchange = ui.spe.onchange = setModelFromChecks;

    ui.shin.oninput = function () {
        var v = parseInt(ui.shin.value, 10); showVal("shinV", v);
        (selectedId < 0 ? buildings : [buildings[selectedId]]).forEach(function (b) { b.shin = v; });
        updateInfo();
    };
    ui.div.oninput = function () { showVal("divV", ui.div.value); rebuildDivided(); };
    ui.time.oninput = function () { hour = parseFloat(ui.time.value); showVal("timeV", Math.floor(hour) + "시"); };
    ui.power.oninput = function () { showVal("powerV", parseFloat(ui.power.value).toFixed(1)); };
    ui.speed.oninput = function () { showVal("speedV", parseFloat(ui.speed.value).toFixed(1)); };
    ui.pConcrete.onclick = function () { applyPreset("concrete"); };
    ui.pGlass.onclick = function () { applyPreset("glass"); };
    ui.pMetal.onclick = function () { applyPreset("metal"); };
    ui.play.onclick = function () { playing = !playing; ui.play.textContent = playing ? "⏸ 정지" : "▶ 재생"; };
    ui.proj.onclick = function () { useOrtho = !useOrtho; ui.proj.textContent = useOrtho ? "투영: 직교" : "투영: 원근"; };
    ui.reset.onclick = function () { cam.radius = CAM_DEFAULT.radius; cam.theta = CAM_DEFAULT.theta; cam.phi = CAM_DEFAULT.phi; };

    // 마우스: 드래그 = 카메라 회전, 휠 = 확대/축소, mousedown·mouseup 위치가 거의 같으면 클릭(고르기)
    var down = null, lx = 0, ly = 0;
    canvas.onmousedown = function (e) { down = [e.clientX, e.clientY]; lx = e.clientX; ly = e.clientY; canvas.className = "drag"; };
    window.onmousemove = function (e) {
        if (!down) return;
        cam.theta -= (e.clientX - lx) * 0.4;
        cam.phi = Math.max(5, Math.min(88, cam.phi + (e.clientY - ly) * 0.4));
        lx = e.clientX; ly = e.clientY;
    };
    window.onmouseup = function (e) {
        canvas.className = "";
        if (down && Math.abs(e.clientX - down[0]) < 4 && Math.abs(e.clientY - down[1]) < 4 && e.target === canvas) pickAt(e.clientX, e.clientY);
        down = null;
    };
    canvas.onwheel = function (e) {
        e.preventDefault();
        cam.radius = Math.max(8, Math.min(90, cam.radius * (e.deltaY > 0 ? 1.08 : 1 / 1.08)));
    };
    window.onresize = resize;
    window.onkeydown = function (e) {
        if (e.key === "1") setShading("flat");
        if (e.key === "2") setShading("vertex");
        if (e.key === "3") setShading("fragment");
    };
}

function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);   // aspect 와 viewport 를 함께 갱신
}

// ================================================================ 고르기(picking) 함수
function ensurePickFBO() {
    if (pickFBO && pickSize[0] === canvas.width && pickSize[1] === canvas.height) return;
    if (pickFBO) { gl.deleteFramebuffer(pickFBO.fb); gl.deleteTexture(pickFBO.tex); gl.deleteRenderbuffer(pickFBO.rb); }
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    var rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, canvas.width, canvas.height);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    pickFBO = { fb: fb, tex: tex, rb: rb };
    pickSize = [canvas.width, canvas.height];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

// 클릭 좌표(윈도우 좌표) -> 건물 id (없으면 -1)
function pickAt(clientX, clientY) {
    var id = readPickId(clientX, clientY);
    selectedId = id;
    syncTarget();
    updateInfo();
}

function readPickId(clientX, clientY) {
    ensurePickFBO();
    var rect = canvas.getBoundingClientRect();
    var px = Math.floor((clientX - rect.left) * canvas.width / rect.width);
    var py = canvas.height - 1 - Math.floor((clientY - rect.top) * canvas.height / rect.height);   // y 뒤집기

    // 선택용 렌더링: 건물마다 고유 색(id), 조명 없이 화면 밖(FBO)에 그린다
    gl.bindFramebuffer(gl.FRAMEBUFFER, pickFBO.fb);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(progUnlit);
    gl.uniformMatrix4fv(loc.u.projection, false, flatten(projM));
    gl.uniform1f(loc.u.uMode, 0.0);
    bindGeo(geo.cube1, "plain");
    buildings.forEach(function (b) {
        var M = mult(translate(b.x, b.h / 2, b.z), scaleM(b.w, b.h, b.d));
        gl.uniformMatrix4fv(loc.u.modelView, false, flatten(mult(viewM, M)));
        gl.uniform3fv(loc.u.uColor, [(b.id + 1) / 255, 0, 0]);               // id 를 색으로 인코딩
        gl.drawArrays(gl.TRIANGLES, 0, geo.cube1.count);
    });
    // 클릭 위치의 색 읽기 -> id
    var pix = new Uint8Array(4);
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pix);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);                                // 일반 렌더링으로 복귀
    return pix[0] - 1;
}

// 디버그/검증용: 건물 중심의 화면 좌표(CSS 픽셀) 계산
window.cityDebug = {
    screenOf: function (id) {
        updateCamera();
        var b = buildings[id];
        var p = mulMV(mult(projM, viewM), [b.x, b.h * 0.5, b.z, 1]);
        var rect = canvas.getBoundingClientRect();
        return [rect.left + (p[0] / p[3] * 0.5 + 0.5) * rect.width, rect.top + (1 - (p[1] / p[3] * 0.5 + 0.5)) * rect.height];
    },
    get buildings() { return buildings; },
    get selected() { return selectedId; },
    state: function () { return { hour: hour, ortho: useOrtho, playing: playing, animTime: animTime, cam: cam }; }
};
