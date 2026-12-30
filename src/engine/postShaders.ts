import * as THREE from 'three';

/**
 * Color Grading LUT approximation + subtle Vignette pass for EffectComposer.
 */
export const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.35 },
    uGradeMode: { value: 0 }, // 0=neutral, 1=warm-film, 2=mineral, 3=noir
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform int uGradeMode;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      if (uGradeMode == 1) {
        // Warm Film: golden highlights, gently lifted charcoal shadows
        col = pow(max(col, vec3(0.0)), vec3(0.95, 0.99, 1.06));
        col += vec3(0.02, 0.012, 0.004);
      } else if (uGradeMode == 2) {
        // Cool Mineral: slate shadows, crisp neutral-cyan highlights
        col = pow(max(col, vec3(0.0)), vec3(1.06, 1.0, 0.94));
        col = mix(col, col * vec3(0.92, 1.02, 1.08), 0.35);
      } else if (uGradeMode == 3) {
        // High Contrast Noir monochrome with faint warm paper tone
        float luma = dot(col, vec3(0.299, 0.587, 0.114));
        luma = smoothstep(0.04, 0.94, luma);
        col = vec3(luma) * vec3(1.02, 0.99, 0.95);
      }

      // Smooth radial vignette
      vec2 d = vUv - 0.5;
      float vig = 1.0 - dot(d, d) * uVignette * 1.45;
      col *= clamp(vig, 0.18, 1.0);

      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

export function createColorGradeUniforms() {
  return {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignette: { value: 0.35 },
    uGradeMode: { value: 0 },
  };
}
