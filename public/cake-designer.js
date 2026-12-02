import * as THREE from './three.module.js';
import { OrbitControls } from './OrbitControls.js';

const $ = id => document.getElementById(id);
const canvas = $('cake-canvas');
let renderer;
try {
  if (document.body.dataset.page === 'designer') renderer = new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
} catch {
  $('photo-status').textContent = 'A 3D nézethez WebGL-t támogató böngésző szükséges.';
}
if (renderer && document.body.dataset.page === 'designer') {
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('rgba(107, 164, 230, 0.22)d0');
  const camera = new THREE.PerspectiveCamera(38,1,.1,100);
  const controls = new OrbitControls(camera,canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 4;
  controls.maxDistance = 11;
  controls.maxPolarAngle = Math.PI * .47;
  controls.target.set(0,.55,0);
  scene.add(new THREE.HemisphereLight(0xfff4e4,0x8a728a,3));
  const light = new THREE.DirectionalLight(0xfff0d5,4);
  light.position.set(3,7,4);
  light.castShadow = true;
  light.shadow.mapSize.set(1024,1024);
  scene.add(light);
  const fill = new THREE.DirectionalLight(0xd7e5ff,2);
  fill.position.set(-4,3,-2);
  scene.add(fill);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200,200),new THREE.MeshStandardMaterial({color:'#612f07',roughness:1}));
  floor.rotation.x = -Math.PI/2;
  floor.position.y = -.16;
  floor.receiveShadow = true;
  scene.add(floor);
  const cake = new THREE.Group();
  scene.add(cake);
  const cream = new THREE.MeshStandardMaterial({color:$('cake-color').value,roughness:.54});
  const icing = new THREE.MeshStandardMaterial({color:'#fff0d3',roughness:.45});
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(1.75,1.75,.12,96),new THREE.MeshStandardMaterial({color:'#eeaa17',roughness:.3}));
  plate.position.y = -.05;
  plate.receiveShadow = true;
  plate.castShadow = true;
  cake.add(plate);
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = mapCanvas.height = 1024;
  const context = mapCanvas.getContext('2d');
  const texture = new THREE.CanvasTexture(mapCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const printMaterial = new THREE.MeshStandardMaterial({map:texture,roughness:.72,side:THREE.DoubleSide});
  let body, print;
  let image;
  let offset = new THREE.Vector2();
  let moving = false;
  let dirty = true;
  function paint() {
    context.fillStyle = '#fff0d3';
    context.fillRect(0,0,1024,1024);
    if (image) {
      const scale = Number($('cake-scale').value)/100;
      const factor = Math.min(1024/image.width,1024/image.height)*scale;
      context.save();
      context.translate(512+offset.x,512+offset.y);
      context.rotate(Number($('cake-angle').value)*Math.PI/180);
      context.drawImage(image,-image.width*factor/2,-image.height*factor/2,image.width*factor,image.height*factor);
      context.restore();
    } else {
      context.fillStyle = '#b87e9d';
      context.font = 'bold 58px sans-serif';
      context.textAlign = 'center';
      context.fillText('A te képed helye',512,520);
    }
    texture.needsUpdate = true;
    dirty = true;
  }
  const pipings = new THREE.Group();
  cake.add(pipings);
  function build() {
    if (body) { cake.remove(body,print); body.geometry.dispose(); print.geometry.dispose(); }
    for (const part of [...pipings.children]) { pipings.remove(part); part.geometry.dispose(); }
    const round = $('cake-shape').value === 'round';
    body = new THREE.Mesh(round ? new THREE.CylinderGeometry(1.4,1.4,1,96) : new THREE.BoxGeometry(2.5,1,2.5),cream);
    body.position.y = .5;
    body.castShadow = true;
    body.receiveShadow = true;
    cake.add(body);
    print = new THREE.Mesh(round ? new THREE.CircleGeometry(1.25,96) : new THREE.PlaneGeometry(2.2,2.2),printMaterial);
    print.rotation.x = -Math.PI/2;
    print.position.y = 1.008;
    cake.add(print);
    for (let index=0;index<48;index++) {
      const angle = index/48*Math.PI*2;
      let x,z;
      if (round) { x=Math.cos(angle)*1.34; z=Math.sin(angle)*1.34; }
      else {
        const edge = index/12;
        const along = (index%12)/12*2.4-1.2;
        if (edge<1) { x=along;z=-1.2; }
        else if (edge<2) { x=1.2;z=along; }
        else if (edge<3) { x=-along;z=1.2; }
        else { x=-1.2;z=-along; }
      }
      const dollop = new THREE.Mesh(new THREE.SphereGeometry(.09,12,8),icing);
      dollop.position.set(x,1.02,z);
      dollop.scale.y = 1.2;
      dollop.castShadow = true;
      pipings.add(dollop);
    }
    dirty = true;
  }
  function reset() {
    camera.position.set(4,4.2,5);
    controls.target.set(0,.55,0);
    offset.set(0,0);
    $('cake-scale').value = 100;
    $('cake-angle').value = 0;
    controls.update();
    paint();
  }
  $('photo').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>10*1024*1024) {
      $('photo-status').textContent = 'Legfeljebb 10 MB-os JPG, PNG vagy WebP képet válassz.';
      return;
    }
    try {
      const next = await createImageBitmap(file,{imageOrientation:'from-image'});
      image?.close();
      image = next;
      offset.set(0,0);
      paint();
      $('photo-status').textContent = file.name;
    } catch { $('photo-status').textContent = 'A kép nem olvasható. Próbálj másik fájlt.'; }
  };
  for (const id of ['cake-scale','cake-angle']) $(id).oninput = paint;
  $('cake-shape').onchange = build;
  $('cake-color').oninput = () => { cream.color.set($('cake-color').value); dirty=true; };
  for (const [id,mode] of [['cake-orbit',false],['cake-move',true]]) {
    $(id).onclick = () => {
      moving=mode;controls.enabled=!mode;
      $('cake-orbit').setAttribute('aria-pressed',!mode);
      $('cake-move').setAttribute('aria-pressed',mode);
      $('cake-hint').textContent=mode ? 'Húzd a képet a torta tetején' : 'Húzd a tortát a forgatáshoz · csippents a nagyításhoz';
    };
  }
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let dragging;
  function hit(event) {
    const rect=canvas.getBoundingClientRect();
    pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
    raycaster.setFromCamera(pointer,camera);
    return raycaster.intersectObject(print)[0]?.uv;
  }
  canvas.addEventListener('pointerdown',event => {
    if (!moving || !image || dragging) return;
    const uv=hit(event);
    if (!uv) return;
    dragging={id:event.pointerId,uv,offset:offset.clone()};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove',event => {
    if (!dragging || event.pointerId!==dragging.id) return;
    const uv=hit(event);
    if (!uv) return;
    offset.set(
      THREE.MathUtils.clamp(dragging.offset.x+(uv.x-dragging.uv.x)*1024,-1024,1024),
      THREE.MathUtils.clamp(dragging.offset.y-(uv.y-dragging.uv.y)*1024,-1024,1024));
    paint();
  });
  for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,() => {dragging=undefined;});
  $('cake-reset').onclick=reset;
  $('cake-export').onclick=() => {
    renderer.render(scene,camera);
    canvas.toBlob(blob => {
      if (!blob) return;
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url;link.download='feti-suti-tortaterv.png';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
  };
  new ResizeObserver(([entry]) => {
    const width=entry.contentRect.width;
    const height=entry.contentRect.height;
    if (!width || !height) return;
    renderer.setSize(width,height,false);
    camera.aspect=width/height;camera.updateProjectionMatrix();dirty=true;
  }).observe(canvas.parentElement);
  controls.addEventListener('change',()=>{dirty=true;});
  build();reset();
  renderer.setAnimationLoop(()=>{
    if (document.hidden) return;
    controls.update();
    if (dirty) {renderer.render(scene,camera);dirty=false;}
  });
}
