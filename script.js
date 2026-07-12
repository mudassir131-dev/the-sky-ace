import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// --- ENGINE VARIABLES ---
let scene, camera, renderer;
let model = null;         // The loaded or procedural airplane model (local space)
let pivotGroup = null;    // Parent container of the model (steered by GSAP ScrollTrigger)
const clock = new THREE.Clock();
let propellers = [];      // Array to store propeller nodes for continuous rotation
let cloudsGroup = null;   // Group container for background clouds

// --- RESPONSIVE CONFIGURATION ---
const config = {
  isMobile: false,
  modelScale: 1.0,
  sec2X: 1.9,
  sec2Y: 0.0,
  sec3X: -1.9,
  sec3Y: 0.0,
  sec4X: 1.9, // Shift to the right side on Section 4
  sec4Y: -0.3,
  sec4Z: 1.2, // Slightly pulled back to clear content bounds
};

// --- WEBGL AVAILABILITY CHECK ---
function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')));
  } catch (e) {
    return false;
  }
}

// Initialize the WebGL Application
function init() {
  // 1. WebGL Availability Check
  if (!isWebGLAvailable()) {
    console.warn('WebGL is not supported in this browser. Activating static layout fallback.');
    document.body.classList.add('no-webgl');
    
    // Remove loader immediately since no 3D loading is needed
    const loaderScreen = document.getElementById('loading-screen');
    if (loaderScreen) loaderScreen.remove();
    return;
  }

  // 2. Initialize Engine
  initEngine();
}

// Set up Three.js Scene, Camera, Lights, and Renderer
function initEngine() {
  const container = document.getElementById('canvas-container');

  // 1. Scene setup
  scene = new THREE.Scene();

  // 2. Camera setup
  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 0, 5.5); // Initial camera depth

  // 3. Renderer setup
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // cap at 2 for performance
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  container.appendChild(renderer.domElement);

  // 4. Lighting setup (Premium Light Mode studio configuration)
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
  scene.add(ambientLight);

  // Main key light - strong and bright to cast subtle shadows
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
  keyLight.position.set(6, 8, 4);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 2048;
  keyLight.shadow.mapSize.height = 2048;
  keyLight.shadow.bias = -0.0001;
  scene.add(keyLight);

  // Rim light - warm fill from opposite side to maintain metallic highlights in monochrome cream
  const rimLight = new THREE.DirectionalLight(0xf3ebd9, 1.2);
  rimLight.position.set(-6, -4, -4);
  scene.add(rimLight);

  // Fill light - soft white to balance shadows and maintain model depth
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.6);
  fillLight.position.set(0, 4, -2);
  scene.add(fillLight);

  // 5. Pivot Group for GSAP ScrollTrigger
  pivotGroup = new THREE.Group();
  pivotGroup.position.set(0, 0, 0);
  pivotGroup.rotation.set(0.2, 0.5, 0); // Hero Section Angle
  scene.add(pivotGroup);

  // 6. Compute initial responsive variables
  updateResponsiveConfig();

  // 7. Load Assets
  loadAsset();

  // 8. Event Listeners
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('unload', disposeResources);
}

// Load GLB or build fallback procedural model
function loadAsset() {
  const loader = new GLTFLoader();
  
  loader.load(
    './assets/plane.glb',
    (gltf) => {
      model = gltf.scene;

      // Center model geometry locally
      const box = new THREE.Box3().setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      model.position.sub(center);

      // Traversal for material highlights, rig cleaning, & propeller detection
      model.traverse((child) => {
        const nodeName = (child.name || '').toLowerCase();
        
        // Hide animation helper rigs, NURBS curves, control locators (like the diamond rig), toon outlines, physics nodes, and specific control meshes
        // Hide all pCube rigging boxes near the engine EXCEPT the circular propeller blur effects
        const isBlurEffect = nodeName.includes('blur');
        const isPCube = nodeName.includes('pcube');
        const isHelper = nodeName.includes('nurb') || 
                         nodeName.includes('circle') || 
                         nodeName.includes('locator') || 
                         nodeName.includes('helper') || 
                         nodeName.includes('control') || 
                         nodeName.includes('tooner') || 
                         nodeName.includes('toon') || 
                         nodeName.includes('nucleus') || 
                         nodeName.includes('outline') ||
                         nodeName.includes('polysurface308') ||
                         nodeName.includes('polysurface406') ||
                         nodeName.includes('polysurface407') ||
                         nodeName.includes('polysurface408') ||
                         nodeName.includes('polysurface409') ||
                         nodeName.includes('polysurface410') ||
                         nodeName.includes('polysurface411');

        if (isHelper || isPCube || isBlurEffect) {
          if (child.isMesh || child.isLine) {
            child.visible = false;
            child.castShadow = false;
            child.receiveShadow = false;
            return;
          }
        }

        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          
          if (child.material) {
            // Force solid opaque rendering to prevent transparent overlay fade over text
            child.material.transparent = false;
            child.material.opacity = 1.0;
            child.material.metalness = child.material.metalness || 0.65;
            child.material.roughness = child.material.roughness || 0.25;
            child.material.needsUpdate = true;
          }
        }

        // Detect propeller meshes dynamically
        if (nodeName.includes('propeller') || nodeName.includes('prop') || nodeName.includes('blade') || nodeName.includes('spinner')) {
          propellers.push(child);
        }
      });

      if (propellers.length === 0) {
        // Heuristic to locate propeller mesh by position and geometry if names don't match
        const planeBox = new THREE.Box3().setFromObject(model);
        const planeSize = planeBox.getSize(new THREE.Vector3());
        
        let bestCandidate = null;
        let maxAspectRatio = 0;
        
        model.traverse((child) => {
          if (child.isMesh) {
            const childBox = new THREE.Box3().setFromObject(child);
            const childSize = childBox.getSize(new THREE.Vector3());
            
            // Check if mesh is elongated (blade-like)
            const dims = [childSize.x, childSize.y, childSize.z];
            dims.sort((a, b) => a - b);
            const aspectRatio = dims[2] / (dims[1] || 1.0);
            
            // Check if child center is in the front or rear 25% of the aircraft Z-length
            const localCenter = child.position;
            const isNearNose = Math.abs(localCenter.z) > planeSize.z * 0.25;
            
            if (aspectRatio > 4 && isNearNose && aspectRatio > maxAspectRatio) {
              maxAspectRatio = aspectRatio;
              bestCandidate = child;
            }
          }
        });
        
        if (bestCandidate) {
          console.log(`Dynamically detected propeller candidate by coordinates: ${bestCandidate.name} (aspect: ${maxAspectRatio.toFixed(1)})`);
          propellers.push(bestCandidate);
        } else {
          console.warn('Propeller node not found in GLTF model. Spinner animation skipped.');
        }
      }

      finishSetup(model);
    },
    (xhr) => {
      // Progress Tracker
      if (xhr.total) {
        const percent = Math.round((xhr.loaded / xhr.total) * 100);
        const progressEl = document.getElementById('loading-progress');
        if (progressEl) progressEl.innerText = `${percent}%`;
      }
    },
    (error) => {
      console.warn('assets/plane.glb failed to load. Initializing procedural 3D fallback.');
      
      // Initialize dynamic procedural biplane fallback
      model = createProceduralPlane();
      finishSetup(model);
    }
  );
}

// Build a beautiful procedural biplane using Primitive shapes matching cream monochrome theme
function createProceduralPlane() {
  const planeGroup = new THREE.Group();

  // Materials conforming strictly to Cream/Caramel palette
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x9c723a, metalness: 0.2, roughness: 0.8 }); // Muted Gold/Bronze
  const wingMat = new THREE.MeshStandardMaterial({ color: 0xb5997f, metalness: 0.1, roughness: 0.7 }); // Soft Caramel
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xf3ebd9, metalness: 0.8, roughness: 0.2 }); // Soft warm cream metal
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x5d4a36, metalness: 0.3, roughness: 0.9 }); // Espresso/Caramel

  // 1. Fuselage
  const fuselageGeo = new THREE.CylinderGeometry(0.2, 0.1, 1.8, 12);
  const fuselage = new THREE.Mesh(fuselageGeo, woodMat);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  planeGroup.add(fuselage);

  // 2. Engine Cowling (Nose)
  const noseGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 12);
  const nose = new THREE.Mesh(noseGeo, metalMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 0.95;
  nose.castShadow = true;
  nose.receiveShadow = true;
  planeGroup.add(nose);

  // 3. Dual Wings
  // Lower Wing
  const wingLowerGeo = new THREE.BoxGeometry(3.0, 0.05, 0.5);
  const wingLower = new THREE.Mesh(wingLowerGeo, wingMat);
  wingLower.position.set(0, -0.15, 0.2);
  wingLower.castShadow = true;
  wingLower.receiveShadow = true;
  planeGroup.add(wingLower);

  // Upper Wing
  const wingUpper = wingLower.clone();
  wingUpper.position.set(0, 0.45, 0.2);
  planeGroup.add(wingUpper);

  // Struts (connect wings)
  const strutGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.6, 6);
  const struts = [
    { x: -1.2, z: 0.1 },
    { x: -1.2, z: 0.3 },
    { x: 1.2, z: 0.1 },
    { x: 1.2, z: 0.3 }
  ];
  struts.forEach((pos) => {
    const strut = new THREE.Mesh(strutGeo, metalMat);
    strut.position.set(pos.x, 0.15, pos.z);
    strut.castShadow = true;
    planeGroup.add(strut);
  });

  // 4. Tail Fins
  const tailHorizGeo = new THREE.BoxGeometry(0.8, 0.03, 0.3);
  const tailHoriz = new THREE.Mesh(tailHorizGeo, wingMat);
  tailHoriz.position.set(0, 0.1, -0.8);
  tailHoriz.castShadow = true;
  planeGroup.add(tailHoriz);

  const tailVertGeo = new THREE.BoxGeometry(0.03, 0.3, 0.3);
  const tailVert = new THREE.Mesh(tailVertGeo, wingMat);
  tailVert.position.set(0, 0.25, -0.8);
  tailVert.castShadow = true;
  planeGroup.add(tailVert);

  // 5. Propeller & Spinner
  const propGroup = new THREE.Group();
  propGroup.position.set(0, 0, 1.12);

  const spinnerGeo = new THREE.SphereGeometry(0.08, 12, 12);
  const spinner = new THREE.Mesh(spinnerGeo, metalMat);
  propGroup.add(spinner);

  const bladeGeo = new THREE.BoxGeometry(0.8, 0.06, 0.02);
  const blade = new THREE.Mesh(bladeGeo, darkMat);
  blade.position.set(0, 0, 0.02);
  propGroup.add(blade);

  planeGroup.add(propGroup);
  // Add propGroup to the propellers array so it spins dynamically
  propellers.push(propGroup);

  return planeGroup;
}



// Finalize WebGL setups: Calculate scale, fade loading screen, and init scroll sequences
function finishSetup(loadedObject) {
  // 1. Calculate dynamic scale to fill 50%-60% height of viewport
  config.modelScale = calculateDynamicScale(loadedObject);
  pivotGroup.scale.setScalar(config.modelScale);
  pivotGroup.add(loadedObject);


  // 2. Fade out and remove loading screen
  const loaderScreen = document.getElementById('loading-screen');
  if (loaderScreen) {
    loaderScreen.style.opacity = 0;
    setTimeout(() => {
      loaderScreen.remove();
    }, 800);
  }

  // 3. Lazy initialize GSAP ScrollTrigger Animations
  initScrollAnimations();

  // 4. Start Render loop
  animate();
}

// Compute scale factor dynamically from model bounding box dimensions (Scaled up to be massive)
function calculateDynamicScale(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1.0;

  // Viewport height in WebGL units at z=0 is: 2 * tan(fov / 2) * cameraDistance
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const vHeight = 2 * Math.tan(fovRad / 2) * camera.position.z;

  let targetRatio = 1.85; // occupy 185% of viewport height on desktop for massive dominant presence
  if (config.isMobile) {
    targetRatio = 1.45; // occupy 145% of viewport height on mobile (remains huge)
  }

  return (vHeight * targetRatio) / maxDim;
}

// Update configs on resize
function updateResponsiveConfig() {
  const width = window.innerWidth;
  config.isMobile = width <= 768;

  if (config.isMobile) {
    config.sec2X = 0.0;
    config.sec2Y = -0.7;
    config.sec3X = 0.0;
    config.sec3Y = -0.7;
    config.sec4X = 0.0; // Centered but shifted down on mobile
    config.sec4Y = -0.95; // Shifted down to clear CTA button
    config.sec4Z = 0.75;
    
    if (camera) {
      camera.position.z = 7.2; // Push camera back on mobile
      camera.updateProjectionMatrix();
    }
  } else {
    config.sec2X = 1.9;
    config.sec2Y = 0.0;
    config.sec3X = -1.9;
    config.sec3Y = 0.0;
    config.sec4X = 1.9; // Shift to the right side on desktop
    config.sec4Y = -0.3;
    config.sec4Z = 1.2;
    
    if (camera) {
      camera.position.z = 5.5; // Default camera distance
      camera.updateProjectionMatrix();
    }
  }

  // Re-scale dynamic model if loaded
  if (pivotGroup && model) {
    config.modelScale = calculateDynamicScale(model);
    pivotGroup.scale.setScalar(config.modelScale);
  }
}

// Resize listener
let resizeTimeout;
function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);

  // Debounce resize parameters recalculation
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    updateResponsiveConfig();
    initScrollAnimations();
    ScrollTrigger.refresh();
  }, 150);
}

// --- GSAP SCROLL-TRIGGER ANIMATION TIMELINE ---
let masterTimeline = null;

function initScrollAnimations() {
  if (masterTimeline) masterTimeline.kill();

  // Master timeline bound to ScrollTrigger
  masterTimeline = gsap.timeline({
    scrollTrigger: {
      trigger: '.scroll-container',
      start: 'top top',
      end: 'bottom bottom',
      scrub: 1.2, // Smooth organic lag-free catchup (1.2s)
    }
  });

  // Sequential Phase Transitions of the 3D plane using explicit holding plateaus across all 7 sections
  masterTimeline
    // --- PHASE 1: Hero -> Section 2 (Airframe specs) ---
    .to(pivotGroup.position, { x: config.sec2X, y: config.sec2Y, z: 0, ease: 'power2.inOut' }, 0.0)
    .to(pivotGroup.rotation, { x: 0.1, y: -1.2, z: 0.25, ease: 'power2.inOut' }, 0.0)

    // --- HOLD SECTION 2 (0.8s to 1.2s) ---

    // --- PHASE 2: Section 2 -> Section 3 (Powerplant specs) ---
    .to(pivotGroup.position, { x: config.sec3X, y: config.sec3Y, z: 0, ease: 'power2.inOut' }, 1.2)
    .to(pivotGroup.rotation, { x: 0.4, y: 2.8, z: -0.1, ease: 'power2.inOut' }, 1.2) // Nose/propeller faces camera

    // --- HOLD SECTION 3 (2.0s to 2.4s) ---

    // --- PHASE 3: Section 3 -> Section 4 (Combat History) ---
    .to(pivotGroup.position, { x: config.sec2X, y: config.sec2Y, z: 0.2, ease: 'power2.inOut' }, 2.4)
    .to(pivotGroup.rotation, { x: 0.35, y: -0.8, z: 0.4, ease: 'power2.inOut' }, 2.4) // Climbing pose

    // --- HOLD SECTION 4 (3.2s to 3.6s) ---

    // --- PHASE 4: Section 4 -> Section 5 (Armament) ---
    .to(pivotGroup.position, { x: config.sec3X, y: config.sec3Y, z: 0.0, ease: 'power2.inOut' }, 3.6)
    .to(pivotGroup.rotation, { x: 0.6, y: 1.2, z: -0.3, ease: 'power2.inOut' }, 3.6) // Top wings pose

    // --- HOLD SECTION 5 (4.4s to 4.8s) ---

    // --- PHASE 5: Section 5 -> Section 6 (Legacy) ---
    .to(pivotGroup.position, { x: config.sec2X, y: config.sec2Y, z: 0.0, ease: 'power2.inOut' }, 4.8)
    .to(pivotGroup.rotation, { x: 0.1, y: -2.2, z: 0.15, ease: 'power2.inOut' }, 4.8) // Banking away pose

    // --- HOLD SECTION 6 (5.6s to 6.0s) ---

    // --- PHASE 6: Section 6 -> Section 7 (CTA) ---
    .to(pivotGroup.position, { x: config.sec4X, y: config.sec4Y, z: config.sec4Z, ease: 'power2.inOut' }, 6.0)
    .to(pivotGroup.rotation, { x: -0.15, y: 0.0, z: 0.0, ease: 'power2.inOut' }, 6.0); // Centers/pitches forward on the right

    // --- HOLD SECTION 7 (6.8s to 7.6s) ---

  // Apple-style tactile slide & scale card animations on scroll (keeping text opacity solid at 1.0)
  const cards = document.querySelectorAll('.glass-panel, #sortie .section-content');
  cards.forEach((card) => {
    gsap.fromTo(card,
      {
        y: 110,
        scale: 0.92,
        rotationX: 8,
      },
      {
        y: 0,
        scale: 1.0,
        rotationX: 0,
        ease: 'power1.out',
        scrollTrigger: {
          trigger: card,
          start: 'top bottom',
          end: 'top center+=80',
          scrub: 1.0,
        }
      }
    );
  });
}

// --- RENDER & ANIMATION LOOP ---
function animate() {
  requestAnimationFrame(animate);

  const time = clock.getElapsedTime();

  // 1. Additive Sine-Wave Idle Float
  if (model) {
    model.position.y = Math.sin(time * 1.5) * 0.15; // slow float (4s period)
    model.rotation.z = Math.sin(time * 0.95) * 0.03;
    model.rotation.x = Math.cos(time * 0.8) * 0.02;
  }

  // 2. Propeller Spin
  if (propellers.length > 0) {
    propellers.forEach((prop) => {
      // Spins on Y and Z axis locally to ensure motion compatibility
      prop.rotation.z += 0.22;
      prop.rotation.y += 0.22;
    });
  }

  renderer.render(scene, camera);
}

// --- RESOURCE DISPOSAL & CLEANUP ---
function disposeResources() {
  if (scene) {
    scene.traverse((object) => {
      if (!object.isMesh) return;

      if (object.geometry) {
        object.geometry.dispose();
      }

      if (object.material) {
        if (Array.isArray(object.material)) {
          object.material.forEach((mat) => disposeMaterial(mat));
        } else {
          disposeMaterial(object.material);
        }
      }
    });
  }

  if (renderer) {
    renderer.dispose();
  }
}

function disposeMaterial(mat) {
  mat.dispose();
  for (const key of Object.keys(mat)) {
    if (mat[key] && typeof mat[key].dispose === 'function') {
      mat[key].dispose();
    }
  }
}

// Run the engine
init();
