"use strict";
/* ============================================================
   MODELOS 3D da Vila das IAs (opcional, com fallback total)
   - Só ativa se existir models/manifest.json com um .glb por morador.
   - Sem manifest/modelos ou sem internet pro Three.js (CDN), a vila
     segue exatamente como era, com os personagens desenhados.
   - Modelos escolhidos: KayKit Character Pack: Adventurers (CC0),
     rigados e animados. Ver MODELOS-3D.md (licença, mapa e o passo
     de aprovação pra baixar/colocar os arquivos em models/).
   - Render: canvas WebGL transparente sobre o mundo 2D, câmera
     sincronizada com o espectador/órbita; casas e árvores entram
     como oclusores invisíveis (só escrevem profundidade), então o
     morador some atrás da casa como deve ser.
   ============================================================ */
(function () {
  /* escolha do clipe de animação pelo estado da simulação (função pura, testável) */
  const CLIP_SYNONYMS = {
    walk:  ["walking", "walk", "running", "run"],
    idle:  ["idle", "unarmed_idle", "breathing"],
    chat:  ["talk", "talking", "interact", "wave", "gesture", "cheer"],
    work:  ["interact", "pickup", "pick_up", "typing", "work", "spellcast", "chop"],
    sit:   ["sit_chair", "sitting", "sit_floor", "sit"],
    sleep: ["lie", "lying", "sleep", "death"],
    happy: ["cheer", "wave", "dance", "jump"],
  };
  function pickClip(names, kind) {
    const lower = names.map(n => String(n).toLowerCase());
    for (const syn of (CLIP_SYNONYMS[kind] || CLIP_SYNONYMS.idle)) {
      let i = lower.findIndex(n => n === syn);
      if (i < 0) i = lower.findIndex(n => n.includes(syn));
      if (i >= 0) return names[i];
    }
    return null;
  }
  function stateKind(a, t) {
    if (a.state === "sleep") return "sleep";
    if (a.state === "walk") return "walk";
    if (a.state === "chat") return "chat";
    if (a.state === "work") return "work";
    if (a.state === "eat" || a.state === "rest") return "sit";
    if (a.state === "hobby" && a.happiness > 72 && Math.floor(t / 4 + a.idx) % 2 === 0) return "happy";
    return "idle";
  }
  const api = { pickClip, stateKind, carregados: {}, ativo: a => !!api.carregados[a.name], erro: null };
  if (typeof window !== "undefined") window.VilaModelos3D = api;
  if (typeof document === "undefined" || typeof fetch === "undefined") return; /* teste em Node */

  const WEAPON_RE = /(sword|shield|staff|wand|crossbow|knife|spellbook|axe|bow|dagger|hammer|spear|mace|arrow|quiver)/i;

  async function init() {
    const Vila = window.Vila;
    if (!Vila) return;
    let manifest;
    try {
      const r = await fetch("models/manifest.json", { cache: "no-store" });
      if (!r.ok) return; /* sem modelos: vila segue desenhada, sem erro */
      manifest = await r.json();
    } catch (e) { return; }

    let THREE, GLTFLoader;
    try {
      THREE = await import("three");
      ({ GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js"));
    } catch (e) {
      api.erro = "Three.js (CDN) não carregou — personagens desenhados";
      console.warn("[vila3d]", api.erro, e);
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.id = "gl";
    canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:1";
    document.getElementById("c").after(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(51, 1, 0.1, 300);
    const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x4c9440, 1.05);
    const sun = new THREE.DirectionalLight(0xfff2d8, 1.6);
    sun.position.set(-18, 30, -12);
    scene.add(hemi, sun);

    /* oclusores invisíveis: casas/árvores escrevem só profundidade */
    const occMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
    Vila.BUILDINGS.forEach(b => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h + 1.6, b.d), occMat);
      m.position.set(b.x, (b.h + 1.6) / 2, b.z);
      m.renderOrder = -1;
      scene.add(m);
    });
    (Vila.TREES || []).forEach(tr => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1.15 * tr.s, 8, 6), occMat);
      m.position.set(tr.x, 2.1 * tr.s, tr.z);
      m.renderOrder = -1;
      scene.add(m);
    });

    const loader = new GLTFLoader();
    const yawOffset = typeof manifest.yawOffset === "number" ? manifest.yawOffset : 0;
    const jobs = Vila.agents.map(async a => {
      const file = manifest[a.name];
      if (!file) return;
      try {
        const gltf = await loader.loadAsync("models/" + file);
        const inner = gltf.scene;
        inner.traverse(o => {
          if (WEAPON_RE.test(o.name || "")) o.visible = false; /* vila pacífica: sem armas */
          if (o.isMesh) { o.frustumCulled = false; }
        });
        /* normaliza a altura pra ~2,35 unidades da vila, pés no chão */
        const box = new THREE.Box3().setFromObject(inner);
        const size = new THREE.Vector3(); box.getSize(size);
        const scale = size.y > 0 ? 2.35 / size.y : 1;
        inner.scale.setScalar(scale);
        inner.position.y = -box.min.y * scale;
        const group = new THREE.Group();
        group.add(inner);
        scene.add(group);
        /* materiais próprios pra tingir por morador (cor, doença, tristeza) */
        const mats = [];
        inner.traverse(o => {
          if (o.isMesh && o.material) {
            o.material = o.material.clone();
            if (o.material.color) mats.push({ mat: o.material, base: o.material.color.clone() });
          }
        });
        const mixer = new THREE.AnimationMixer(inner);
        const clips = {};
        (gltf.animations || []).forEach(c => { clips[c.name] = mixer.clipAction(c); });
        api.carregados[a.name] = {
          group, inner, mixer, clips, clipNames: Object.keys(clips),
          mats, atual: null, baseY: inner.position.y,
          cor: new THREE.Color(a.color),
        };
        console.info("[vila3d]", a.name, "->", file, "clipes:", Object.keys(clips).join(", "));
      } catch (e) {
        console.warn("[vila3d] falhou", a.name, file, e);
      }
    });
    await Promise.all(jobs);
    const n = Object.keys(api.carregados).length;
    if (!n) { canvas.remove(); api.erro = "manifest existe mas nenhum modelo carregou"; return; }
    const badge = document.getElementById("brainBadge");
    if (badge) badge.textContent += ` · 🎭 ${n} modelo(s) 3D CC0`;

    const tmpColor = new THREE.Color(), green = new THREE.Color("#5ac86e"), gray = new THREE.Color("#8a8f98");
    let last = performance.now();
    function frame(now) {
      requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const t = now / 1000;
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight;
      /* mesmo FOV do render 2D (F = H*1,05) e mesma câmera da simulação */
      camera.fov = 2 * Math.atan(0.5 / 1.05) * 180 / Math.PI;
      camera.updateProjectionMatrix();
      Vila.computeCam();
      const b = Vila.getCamBasis();
      camera.position.set(b.pos.x, b.pos.y, b.pos.z);
      camera.lookAt(b.pos.x + b.f.x, b.pos.y + b.f.y, b.pos.z + b.f.z);
      const night = Vila.nightFactor ? Vila.nightFactor() : 0;
      hemi.intensity = 1.05 - night * 0.62;
      sun.intensity = 1.6 - night * 1.25;

      for (const a of Vila.agents) {
        const m = api.carregados[a.name];
        if (!m) continue;
        m.group.position.set(a.x, 0, a.z);
        m.group.rotation.y = a.heading + yawOffset;
        const kind = stateKind(a, t);
        const clipName = pickClip(m.clipNames, kind) || pickClip(m.clipNames, "idle");
        if (clipName && clipName !== m.atual) {
          const next = m.clips[clipName];
          next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.25).play();
          if (m.atual && m.clips[m.atual]) m.clips[m.atual].fadeOut(0.25);
          m.atual = clipName;
        }
        if (m.atual && m.clips[m.atual]) {
          m.clips[m.atual].timeScale =
            kind === "walk" ? (a.disease ? 0.55 : a.happiness > 75 ? 1.15 : 1) :
            kind === "sleep" ? 0.35 : 1;
        }
        /* sem clipe de deitar: deita o modelo na marra pra dormir */
        const lying = kind === "sleep" && !pickClip(m.clipNames, "sleep");
        m.inner.rotation.x += ((lying ? -Math.PI / 2 : 0) - m.inner.rotation.x) * Math.min(1, dt * 5);
        m.inner.position.y = m.baseY + (lying ? 0.32 : 0);
        /* tingimento: cor do morador + verde de doente + cinza de triste */
        for (const { mat, base } of m.mats) {
          tmpColor.copy(base).lerp(m.cor, 0.22);
          if (a.disease) tmpColor.lerp(green, 0.45);
          else if (a.happiness < 32) tmpColor.lerp(gray, 0.35);
          mat.color.copy(tmpColor);
        }
        m.mixer.update(dt);
      }
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  }
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", init);
  else init();
})();
