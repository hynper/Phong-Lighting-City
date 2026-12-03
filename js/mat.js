// mat.js - 교재의 MV.js와 같은 이름·사용법을 갖는 최소 벡터/행렬 라이브러리
// (외부 의존성 없이 단독으로 동작하도록 직접 작성)
// 행렬은 JS 배열의 배열(행 우선)로 표현하고, flatten()에서 열 우선으로 바꿔 GPU에 보낸다.

"use strict";

function radians(deg) { return deg * Math.PI / 180.0; }

function vec3(x, y, z) { return [x, y, z]; }
function vec4(x, y, z, w) { return [x, y, z, w]; }

function add(u, v) { return u.map(function (a, i) { return a + v[i]; }); }
function subtract(u, v) { return u.map(function (a, i) { return a - v[i]; }); }
function scale(s, u) { return u.map(function (a) { return s * a; }); }
function dot(u, v) { var s = 0; for (var i = 0; i < u.length; i++) s += u[i] * v[i]; return s; }
function length(u) { return Math.sqrt(dot(u, u)); }
function normalize(u) {
    var len = length(u);
    return len > 0 ? u.map(function (a) { return a / len; }) : u.slice();
}
function cross(u, v) {
    return [u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0]];
}

function identity() {
    return [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
}

function mult(a, b) {                 // 행렬 곱 a * b (오른쪽 행렬이 먼저 적용된다)
    var r = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (var i = 0; i < 4; i++)
        for (var j = 0; j < 4; j++)
            for (var k = 0; k < 4; k++) r[i][j] += a[i][k] * b[k][j];
    return r;
}

function translate(x, y, z) {
    var m = identity(); m[0][3] = x; m[1][3] = y; m[2][3] = z; return m;
}

function rotateX(deg) {
    var c = Math.cos(radians(deg)), s = Math.sin(radians(deg)), m = identity();
    m[1][1] = c; m[1][2] = -s; m[2][1] = s; m[2][2] = c; return m;
}
function rotateY(deg) {
    var c = Math.cos(radians(deg)), s = Math.sin(radians(deg)), m = identity();
    m[0][0] = c; m[0][2] = s; m[2][0] = -s; m[2][2] = c; return m;
}
function rotateZ(deg) {
    var c = Math.cos(radians(deg)), s = Math.sin(radians(deg)), m = identity();
    m[0][0] = c; m[0][1] = -s; m[1][0] = s; m[1][1] = c; return m;
}

function lookAt(eye, at, up) {        // 카메라 위치 지정 -> 모델-뷰 행렬
    var n = normalize(subtract(eye, at));   // 카메라가 보는 반대 방향 (+z)
    var u = normalize(cross(up, n));        // 오른쪽 (+x)
    var v = normalize(cross(n, u));         // 위쪽 (+y)
    return [[u[0], u[1], u[2], -dot(u, eye)],
            [v[0], v[1], v[2], -dot(v, eye)],
            [n[0], n[1], n[2], -dot(n, eye)],
            [0, 0, 0, 1]];
}

function perspective(fovy, aspect, near, far) {   // 원근 투영 행렬
    var f = 1.0 / Math.tan(radians(fovy) / 2.0);
    var d = near - far;
    return [[f / aspect, 0, 0, 0],
            [0, f, 0, 0],
            [0, 0, (near + far) / d, 2 * near * far / d],
            [0, 0, -1, 0]];
}

function ortho(l, r, b, t, n, f) {                // 직교 투영 행렬
    return [[2 / (r - l), 0, 0, -(r + l) / (r - l)],
            [0, 2 / (t - b), 0, -(t + b) / (t - b)],
            [0, 0, -2 / (f - n), -(f + n) / (f - n)],
            [0, 0, 0, 1]];
}

// 행렬 x 벡터 (w 성분은 호출 쪽에서 지정: 위치는 1, 방향은 0)
function mulMV(m, v) {
    var r = [0, 0, 0, 0];
    for (var i = 0; i < 4; i++)
        for (var j = 0; j < 4; j++) r[i] += m[i][j] * v[j];
    return r;
}

function transpose3(m) {              // 3x3 부분 전치 (회전 행렬의 역행렬)
    return [[m[0][0], m[1][0], m[2][0]],
            [m[0][1], m[1][1], m[2][1]],
            [m[0][2], m[1][2], m[2][2]]];
}

function flatten(v) {                 // 행 우선 JS 배열 -> 열 우선 Float32Array
    if (v.matrix === true || (Array.isArray(v) && Array.isArray(v[0]))) {
        var rows = v.length, cols = v[0].length;
        var out = new Float32Array(rows * cols);
        for (var j = 0; j < cols; j++)
            for (var i = 0; i < rows; i++) out[j * rows + i] = v[i][j];
        return out;
    }
    return new Float32Array(v);
}
