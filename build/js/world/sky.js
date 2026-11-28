import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { MOBILE } from '../core/config.js';
import { Environment } from '../core/environment.js';
import { MAT, PaintedTexture, setWetness } from '../core/gfx.js';
import { fbm, smoothstep } from '../core/noise.js';
import { rand } from '../core/math.js';
const sunVector = (elevation, azimuth, out = new THREE.Vector3()) => out.set(Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth));
function configureSky(sky, sun, cloud) {
    const u = sky.material.uniforms;
    u['turbidity'].value = 4.5 + cloud * 8;
    u['rayleigh'].value = 1.25 + cloud * 1.2;
    u['mieCoefficient'].value = 0.0045 + cloud * 0.012;
    u['mieDirectionalG'].value = 0.8 - cloud * 0.15;
    u['sunPosition'].value.copy(sun);
}
const DAY = new THREE.Color(0xc9d5df), OVERCAST = new THREE.Color(0x9ba4ac), DUSK = new THREE.Color(0xd8b496), NIGHT = new THREE.Color(0x0b1017);
const RAIN_DROPS = 3500;
const RAIN_BOX = { x: 70, y: 40, z: 70 };
/**
 * Sky, light and weather: a physically based sky that follows the game clock, image-based
 * lighting from a bank of pre-rendered sky environments, sun and moonlight with shadows, stars,
 * clouds, rain and fog. Also turns up emissive lamps after dark.
 */
export class Atmosphere {
    constructor(scene, renderer) {
        this.scene = scene;
        this.renderer = renderer;
        this.sky = new Sky();
        this.clouds = new THREE.Group();
        /** Environment maps keyed by `${hour}:${overcast}`. */
        this.envBank = new Map();
        this.bankHours = [0, 5, 6, 7, 8, 10, 12, 14, 16, 18, 19, 20, 21, 22];
        this.currentEnv = '';
        this.sunDir = new THREE.Vector3();
        this.sky.scale.setScalar(15000);
        this.sky.renderOrder = -1;
        scene.add(this.sky);
        this.buildEnvironmentBank();
        this.fog = new THREE.Fog(DAY.getHex(), 600, 9000);
        scene.fog = this.fog;
        this.sun = new THREE.DirectionalLight(0xfff1dd, 3.4);
        this.sun.castShadow = true;
        this.sun.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048);
        const cam = this.sun.shadow.camera;
        cam.left = -60;
        cam.right = 60;
        cam.top = 60;
        cam.bottom = -60;
        cam.near = 1;
        cam.far = 600;
        cam.updateProjectionMatrix();
        this.sun.shadow.bias = -0.0004;
        this.sun.shadow.normalBias = 0.04;
        scene.add(this.sun, this.sun.target);
        this.hemi = new THREE.HemisphereLight(0xbfd6ff, 0x4a5a32, 0.35);
        scene.add(this.hemi);
        this.buildClouds();
        scene.add(this.clouds);
        const starPos = new Float32Array(2600 * 3);
        for (let i = 0; i < 2600; i++) {
            const v = new THREE.Vector3(rand(-1, 1), rand(0.05, 1), rand(-1, 1)).normalize().multiplyScalar(9000);
            starPos.set([v.x, v.y, v.z], i * 3);
        }
        const starGeo = new THREE.BufferGeometry();
        starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
        this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0, depthWrite: false }));
        this.stars.frustumCulled = false;
        scene.add(this.stars);
        this.rainPos = new Float32Array(RAIN_DROPS * 6);
        for (let i = 0; i < RAIN_DROPS; i++) {
            const x = rand(-1, 1) * RAIN_BOX.x / 2, y = rand(0, RAIN_BOX.y), z = rand(-1, 1) * RAIN_BOX.z / 2;
            this.rainPos.set([x, y, z, x + 0.03, y - 0.7, z], i * 6);
        }
        const rainGeo = new THREE.BufferGeometry();
        rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
        this.rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xb8c4d0, transparent: true, opacity: 0, depthWrite: false }));
        this.rain.frustumCulled = false;
        scene.add(this.rain);
    }
    buildEnvironmentBank() {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        const envScene = new THREE.Scene();
        const envSky = new Sky();
        envSky.scale.setScalar(50);
        envScene.add(envSky);
        const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3c4a2a }));
        ground.position.y = -2;
        envScene.add(ground);
        const probe = new Environment();
        for (const hour of this.bankHours) {
            for (const overcast of [0, 1]) {
                probe.seconds = hour * 3600;
                configureSky(envSky, sunVector(probe.sunElevation, probe.sunAzimuth), overcast);
                const dark = probe.darkness;
                ground.material.color.setHex(0x3c4a2a).multiplyScalar(1 - dark * 0.9);
                this.envBank.set(`${hour}:${overcast}`, pmrem.fromScene(envScene, 0.02).texture);
            }
        }
        pmrem.dispose();
    }
    buildClouds() {
        const textures = [0, 1, 2].map((seed) => new PaintedTexture(256, 128, (ctx, w, h) => {
            const img = ctx.createImageData(w, h);
            for (let y = 0; y < h; y++)
                for (let x = 0; x < w; x++) {
                    const nx = x / w - 0.5, ny = y / h - 0.55;
                    const falloff = Math.max(0, 1 - (nx * nx * 4 + ny * ny * 9) * 1.2);
                    const n = fbm(x * 0.03 + seed * 13, y * 0.05 + seed * 7, 5);
                    const a = Math.max(0, n * 1.6 - 0.55) * falloff;
                    const shade = 235 + (0.5 - ny) * 25 - (1 - n) * 25;
                    const i = (y * w + x) * 4;
                    img.data[i] = shade;
                    img.data[i + 1] = shade;
                    img.data[i + 2] = shade + 6;
                    img.data[i + 3] = Math.min(255, a * 400);
                }
            ctx.putImageData(img, 0, 0);
        }).texture);
        for (let i = 0; i < 46; i++) {
            const mat = new THREE.SpriteMaterial({ map: textures[i % 3], fog: false, transparent: true, depthWrite: false, opacity: 0 });
            mat.userData.base = rand(0.7, 0.95);
            mat.userData.order = i / 46; // lower values show first as cloud cover grows
            const s = new THREE.Sprite(mat);
            const a = rand(0, Math.PI * 2), r = rand(900, 7500);
            s.position.set(Math.cos(a) * r, rand(800, 1600), Math.sin(a) * r);
            const size = rand(1000, 2600);
            s.scale.set(size, size * rand(0.3, 0.45), 1);
            this.clouds.add(s);
        }
    }
    /** Shadow map resolution (lowered on slow devices to keep the frame rate). */
    setShadowSize(size) {
        this.sun.shadow.mapSize.set(size, size);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
    }
    /** Follows the game clock and weather, and keeps lights and shadows centred on the truck. */
    update(dt, env, truckX, truckY, truckZ, camera) {
        const elev = env.sunElevation;
        const dark = env.darkness;
        const cloud = env.cloud;
        sunVector(elev, env.sunAzimuth, this.sunDir);
        configureSky(this.sky, this.sunDir, cloud);
        this.sky.position.copy(camera.position);
        // Sunlight by day, dim blue moonlight by night.
        const day = smoothstep(-0.03, 0.22, elev);
        const light = this.sun;
        if (elev > -0.05) {
            light.position.copy(this.sunDir);
            light.color.setHSL(0.09, 0.6 - day * 0.45, 0.6 + day * 0.32);
            light.intensity = 3.4 * day * (1 - 0.82 * cloud) + 0.02;
        }
        else {
            sunVector(0.75, env.sunAzimuth + Math.PI, light.position);
            light.color.setHex(0x9fb4ff);
            light.intensity = 0.28 * (1 - 0.8 * cloud);
        }
        const snap = 120 / 2048;
        const sx = Math.round(truckX / snap) * snap, sz = Math.round(truckZ / snap) * snap;
        light.position.multiplyScalar(300).add(new THREE.Vector3(sx, truckY, sz));
        light.target.position.set(sx, truckY, sz);
        this.hemi.intensity = 0.05 + 0.3 * day * (1 - 0.4 * cloud);
        // Exposure adapts like an eye: brighter at night and under heavy cloud.
        const exposure = 0.62 + dark * 0.9 + cloud * 0.18 * (1 - dark);
        this.renderer.toneMappingExposure += (exposure - this.renderer.toneMappingExposure) * (1 - Math.exp(-dt * 0.8));
        // Image-based lighting from the nearest pre-rendered sky.
        const hour = env.hour;
        let best = this.bankHours[0], bestD = Infinity;
        for (const h of this.bankHours) {
            const d = Math.min(Math.abs(h - hour), 24 - Math.abs(h - hour));
            if (d < bestD) {
                bestD = d;
                best = h;
            }
        }
        const key = `${best}:${cloud > 0.5 ? 1 : 0}`;
        if (key !== this.currentEnv) {
            this.currentEnv = key;
            this.scene.environment = this.envBank.get(key) ?? null;
        }
        // Fog: hazy blue by day, grey under cloud, warm at dusk, near-black at night; thick in rain.
        const dusk = (1 - Math.abs(elev - 0.06) / 0.16) * (1 - cloud);
        this.fog.color.copy(DAY).lerp(OVERCAST, cloud).lerp(DUSK, Math.max(0, dusk) * 0.6).lerp(NIGHT, dark);
        this.fog.near = 600 * (1 - 0.75 * env.rain);
        this.fog.far = 9000 * (1 - 0.78 * env.rain) * (1 - 0.3 * cloud);
        this.stars.material.opacity = Math.max(0, dark - 0.3) * (1 - cloud) * 1.2;
        this.stars.position.copy(camera.position);
        this.clouds.position.set(camera.position.x, 0, camera.position.z);
        this.clouds.rotation.y += dt * 0.0015;
        const shade = (1 - dark * 0.88) * (1 - cloud * 0.45);
        for (const c of this.clouds.children) {
            const m = c.material;
            const shown = smoothstep(m.userData.order - 0.05, m.userData.order + 0.15, 0.25 + cloud * 0.9);
            m.opacity = m.userData.base * shown;
            m.color.setScalar(shade);
        }
        // Rain streaks falling around the camera.
        const rainMat = this.rain.material;
        rainMat.opacity = 0.42 * env.rain;
        rainMat.color.setScalar(0.75 - dark * 0.55);
        this.rain.visible = env.rain > 0.02;
        if (this.rain.visible) {
            const fall = dt * 17;
            for (let i = 0; i < RAIN_DROPS; i++) {
                const k = i * 6;
                let y = this.rainPos[k + 1] - fall;
                if (y < 0)
                    y += RAIN_BOX.y;
                this.rainPos[k + 1] = y;
                this.rainPos[k + 4] = y - 0.7;
            }
            this.rain.geometry.attributes.position.needsUpdate = true;
            this.rain.position.set(camera.position.x, camera.position.y - RAIN_BOX.y / 2, camera.position.z);
        }
        setWetness(env.wetness);
        // Lamps glow after dark.
        MAT.headLight.emissiveIntensity = 1.2 + dark * 9;
        MAT.tailLight.emissiveIntensity = 1.6 + dark * 4;
        MAT.amber.emissiveIntensity = 1.2 + dark * 3;
    }
}
