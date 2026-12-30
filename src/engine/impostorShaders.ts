export const IMPOSTOR_VERTEX_SHADER = /* glsl */ `
  in vec3 aPosA;
  in vec3 aPosB;
  in vec3 aColA;
  in vec3 aColB;
  in vec3 aNormA;
  in vec3 aNormB;
  in float aSortU;
  in float aSeed;

  uniform float uTime;
  uniform float uMorph;
  uniform float uMorphTurbulence;
  uniform float uPointSize;
  uniform float uFurLength;
  uniform int uImpostorMode;   // 0 = sphere, 1 = capsule (fur), 2 = disc
  uniform float uNoiseAmp;
  uniform float uNoiseFreq;
  uniform float uRippleAmp;
  uniform float uRippleFreq;
  uniform vec3 uCropMin;
  uniform vec3 uCropMax;
  uniform sampler2D uAudioTex;
  uniform float uAudioActive;
  uniform float uAudioGain;
  uniform float uAudioRow;
  uniform float uAudioScaleBoost;
  uniform float uAudioWaveSpeed;
  uniform float uViewportHeight;
  uniform float uIsWebcam;

  // Analytical impostor shader interface
  out vec2 vQuadUv;         // -1.0 to +1.0 across quad/point
  out vec3 vViewPos;        // point center in view space
  out float vWorldRadius;   // actual scaled radius
  out vec3 vColor;
  out float vMode;          // 0.0 = disc, 1.0 = sphere, 2.0 = capsule

  // Auxiliary varyings for surface inspection & crop gating
  out float vElevation;
  out float vAudioEnergy;
  out float vCropAlive;

  // Compact 3D Simplex noise (Ashima Arts)
  vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod(i, 289.0);
    vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  vec3 curlOffset(vec3 p) {
    float nx = snoise(p);
    float ny = snoise(p + vec3(31.4, 17.2, 5.1));
    float nz = snoise(p + vec3(11.9, 43.7, 23.3));
    return vec3(ny - nz, nz - nx, nx - ny);
  }

  void main() {
    vQuadUv = position.xy;

    // Map studio UI enum (0=sphere, 1=capsule, 2=disc) to shader vMode (0=disc, 1=sphere, 2=capsule)
    if (uImpostorMode == 2) {
      vMode = 0.0;
    } else if (uImpostorMode == 1) {
      vMode = 2.0;
    } else {
      vMode = 1.0;
    }

    // Dual-cloud morph interpolation (bypassed when webcam mode is active)
    float m = uIsWebcam > 0.5 ? 0.0 : uMorph;
    vec3 basePos = mix(aPosA, aPosB, m);
    vec3 baseCol = mix(aColA, aColB, m);
    vec3 baseNorm = normalize(mix(aNormA, aNormB, m) + vec3(0.0, 1e-4, 0.0));

    // GPU Bounding-Box crop check in normalized [-2.15, 2.15] world space
    vec3 cropMinWorld = uCropMin * 2.15;
    vec3 cropMaxWorld = uCropMax * 2.15;
    bool inside =
      basePos.x >= cropMinWorld.x && basePos.x <= cropMaxWorld.x &&
      basePos.y >= cropMinWorld.y && basePos.y <= cropMaxWorld.y &&
      basePos.z >= cropMinWorld.z && basePos.z <= cropMaxWorld.z;

    if (!inside) {
      vCropAlive = 0.0;
      vViewPos = vec3(0.0, 0.0, -10.0);
      vWorldRadius = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
      return;
    }
    vCropAlive = 1.0;

    // Curl-like morph turbulence peaking midway between Cloud A and Cloud B
    float morphArc = sin(m * 3.14159265);
    vec3 morphCurl = curlOffset(basePos * 1.15 + vec3(0.0, uTime * 0.25, 0.0));
    vec3 pos = basePos + morphCurl * morphArc * uMorphTurbulence * 0.85;

    // Ambient 3D Simplex noise displacement
    float n1 = snoise(basePos * uNoiseFreq + vec3(uTime * 0.45, uTime * 0.3, -uTime * 0.25));
    float n2 = snoise(basePos * uNoiseFreq * 1.65 + vec3(-uTime * 0.25, uTime * 0.5, 4.2));
    pos += baseNorm * (n1 * uNoiseAmp);

    // Circular radial wave ripple
    float radialDist = length(basePos.xz);
    float ripple = sin(radialDist * uRippleFreq - uTime * 2.2) * uRippleAmp;
    pos += baseNorm * ripple;

    // Rolling FFT Audio Ring-Buffer sampling along sorted spatial order (aSortU)
    float audioEnergy = 0.0;
    if (uAudioActive > 0.5) {
      float freqCoord = clamp(fract(aSortU * 1.0), 0.0, 1.0);
      float rowCoord = fract(uAudioRow - aSortU * 0.45 * uAudioWaveSpeed);
      audioEnergy = texture(uAudioTex, vec2(freqCoord, rowCoord)).r * uAudioGain;
      pos += baseNorm * (audioEnergy * 0.34);
    }
    vAudioEnergy = audioEnergy;

    // Compute view-space point center
    vec4 mvCenter = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = mvCenter.xyz;
    vElevation = clamp((basePos.y + 2.0) * 0.25, 0.0, 1.0);
    vColor = baseCol;

    // Calibrated point radius with organic variation & audio pulse
    float sizeVar = 0.78 + aSeed * 0.44;
    float baseRadius = 0.032 * uPointSize * sizeVar;
    baseRadius *= (1.0 + ripple * 1.4 + audioEnergy * uAudioScaleBoost * 0.85);
    vWorldRadius = max(0.004, baseRadius);

    // Impostor quad shaping in view space
    vec2 quadOffset = position.xy;
    if (uImpostorMode == 1) {
      // "Piñata Fur" mode: oriented 3D capsules tilted along surface normal + noise flow
      vec3 flow = normalize(baseNorm + vec3(n1 * 0.65, n2 * 0.45, n1 * 0.55) + 1e-4);
      vec3 viewDir = normalize((modelViewMatrix * vec4(flow, 0.0)).xyz + vec3(0.0, 0.0, 1e-4));
      vec2 screenAxis = viewDir.xy;
      float axisLen = length(screenAxis);
      if (axisLen < 0.001) {
        screenAxis = vec2(0.0, 1.0);
      } else {
        screenAxis /= axisLen;
      }
      // Right-handed basis (det = +1) so CCW quad winding faces the camera
      vec2 perpAxis = vec2(screenAxis.y, -screenAxis.x);

      float capsuleLen = vWorldRadius * uFurLength * (1.0 + audioEnergy * 0.9);
      float capsuleThick = vWorldRadius * 0.52;

      vec2 expanded = perpAxis * (quadOffset.x * capsuleThick)
                    + screenAxis * (quadOffset.y * capsuleLen);
      mvCenter.xy += expanded;
    } else {
      mvCenter.xy += quadOffset * vWorldRadius;
    }

    gl_Position = projectionMatrix * mvCenter;
  }
`;

export const IMPOSTOR_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  // Vertex outputs matching the analytical impostor specification
  in vec2 vQuadUv;         // -1.0 to +1.0 across quad/point
  in vec3 vViewPos;        // point center in view space
  in float vWorldRadius;   // actual scaled radius
  in vec3 vColor;
  in float vMode;          // 0.0 = disc, 1.0 = sphere, 2.0 = capsule

  in float vElevation;
  in float vAudioEnergy;
  in float vCropAlive;

  uniform int uShadingMode;    // 0 = PBR, 1 = MatCap, 2 = Normal, 3 = Elevation
  uniform float uRoughness;
  uniform float uMetallic;
  uniform mat4 uProjMatrix;
  uniform float uUseDepthWrite;
  uniform float uDirectToScreen;

  out vec4 fragColor;

  vec3 elevationPalette(float t) {
    vec3 c0 = vec3(0.09, 0.15, 0.25);
    vec3 c1 = vec3(0.22, 0.42, 0.49);
    vec3 c2 = vec3(0.76, 0.53, 0.31);
    vec3 c3 = vec3(0.95, 0.87, 0.72);
    vec3 col = mix(c0, c1, smoothstep(0.0, 0.36, t));
    col = mix(col, c2, smoothstep(0.32, 0.72, t));
    col = mix(col, c3, smoothstep(0.68, 1.0, t));
    return col;
  }

  vec3 finalizeColor(vec3 srgbColor) {
    // When feeding EffectComposer + OutputPass (GPU), convert sRGB output to linear
    // so OutputPass handles final encoding without double-gamma.
    if (uDirectToScreen < 0.5) {
      return pow(max(srgbColor, vec3(0.0)), vec3(2.2));
    }
    return clamp(srgbColor, 0.0, 1.0);
  }

  void main() {
    if (vCropAlive < 0.5) discard;

    vec2 uv = vQuadUv;
    float r2 = dot(uv, uv);
    vec3 tintedColor = mix(vColor, vec3(1.0, 0.62, 0.28), clamp(vAudioEnergy * 0.32, 0.0, 0.42));

    // Mode 0: Crisp Flat Disc
    if (vMode < 0.5) {
      if (r2 > 1.0) discard;
      gl_FragDepth = gl_FragCoord.z;
      fragColor = vec4(finalizeColor(tintedColor), 1.0);
      return;
    }

    // Mode 1 & 2: Analytical Sphere / Capsule Normal
    float z = 0.0;
    vec3 normal = vec3(0.0, 0.0, 1.0);

    if (vMode < 1.5) {
      if (r2 > 1.0) discard;
      z = sqrt(1.0 - r2);
      normal = normalize(vec3(uv.x, uv.y, z));
    } else {
      // Capsule / Fur cylinder profile along Y
      if (abs(uv.x) > 1.0 || abs(uv.y) > 1.0) discard;
      z = sqrt(max(0.0, 1.0 - uv.x * uv.x));
      normal = normalize(vec3(uv.x, uv.y * 0.25, z));
    }

    // Write true 3D depth for accurate Depth of Field & self-occlusion
    if (uUseDepthWrite > 0.5) {
      vec4 clipPos = uProjMatrix * vec4(vViewPos + vec3(0.0, 0.0, normal.z * vWorldRadius), 1.0);
      float ndcDepth = clipPos.z / clipPos.w;
      gl_FragDepth = ((gl_DepthRange.diff * ndcDepth) + gl_DepthRange.near + gl_DepthRange.far) * 0.5;
    } else {
      gl_FragDepth = gl_FragCoord.z;
    }

    // Fake SSAO cavity darkening near edges of sphere
    float ao = mix(0.45, 1.0, normal.z);
    if (vMode >= 1.5) {
      // Gentle root-to-tip depth gradient along capsule fibers
      ao *= mix(0.68, 1.08, clamp(uv.y * 0.5 + 0.5, 0.0, 1.0));
    }

    if (uShadingMode == 1) {
      // Sculptural Studio MatCap
      vec2 mcUv = normal.xy * 0.5 + 0.5;
      float dome = pow(max(0.0, 1.0 - length(mcUv - vec2(0.36, 0.72)) * 1.35), 2.8);
      float rimBand = pow(1.0 - max(0.0, normal.z), 2.4);
      float lowerBounce = smoothstep(0.35, 0.0, mcUv.y) * 0.32;
      vec3 matcap = vec3(0.22, 0.24, 0.27)
                  + vec3(0.95, 0.88, 0.78) * dome * 0.9
                  + vec3(0.45, 0.62, 0.76) * rimBand * 0.55
                  + vec3(0.35, 0.26, 0.20) * lowerBounce;
      vec3 col = mix(matcap, matcap * tintedColor * 1.35, 0.55) * ao;
      fragColor = vec4(finalizeColor(col), 1.0);
      return;
    }

    if (uShadingMode == 2) {
      // Surface Normal Inspector
      fragColor = vec4(finalizeColor(normal * 0.5 + 0.5), 1.0);
      return;
    }

    if (uShadingMode == 3) {
      // Elevation Strata Thermal Map
      vec3 strata = elevationPalette(vElevation);
      float shade = 0.52 + 0.48 * max(0.0, dot(normal, normalize(vec3(0.5, 0.8, 0.6))));
      fragColor = vec4(finalizeColor(strata * shade * ao * 1.15), 1.0);
      return;
    }

    // Studio Lighting (Key + Fill + Rim + Metallic/Roughness approx)
    vec3 viewDir = normalize(-vViewPos);
    vec3 keyDir = normalize(vec3(0.5, 0.8, 0.6));
    vec3 fillDir = normalize(vec3(-0.6, -0.2, 0.4));

    float diffKey = max(dot(normal, keyDir), 0.0);
    float diffFill = max(dot(normal, fillDir), 0.0) * 0.35;
    vec3 halfVec = normalize(keyDir + viewDir);
    float specPower = mix(8.0, 96.0, 1.0 - uRoughness);
    float spec = pow(max(dot(normal, halfVec), 0.0), specPower) * mix(0.15, 0.9, uMetallic);
    float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.0);

    vec3 baseCol = mix(tintedColor, tintedColor * 0.6, uMetallic);
    vec3 litColor = baseCol * (0.18 + diffKey * 0.85 + diffFill) * ao
                  + mix(vec3(1.0), tintedColor, uMetallic) * spec
                  + vec3(0.4, 0.65, 1.0) * fresnel * 0.35;

    fragColor = vec4(finalizeColor(litColor), 1.0);
  }
`;
