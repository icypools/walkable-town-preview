// Shared materials. All walls, roofs and paving use one material with a stack of photo textures, so a whole
// neighbourhood draws in a handful of calls.
import * as THREE from 'three';

export const LAYERS = [
  'brick_red',
  'brick_flemish',
  'brick_brown',
  'brick_stock',
  'brick_dark',
  'brick_orange',
  'brick_white',
  'stucco',
  'stucco_smooth',
  'adobe',
  'limestone',
  'brownstone',
  'rustic',
  'clapboard',
  'cedar',
  'panel',
  'slate_dark',
  'clay',
  'shingle',
  'zinc',
  'gravel',
  'asphalt',
  'concrete',
  'brickpave',
  'setts',
  'plaza_stone',
  'path_gravel',
  'mulch',
  'lawn',
  'plain',
];
export const L = Object.fromEntries(LAYERS.map((n, i) => [n, i]));
export const U = {
  uDay: { value: 1 },
  uNight: { value: 0 },
  uTime: { value: 0 },
  uWet: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color(1, 1, 1) },
};

const NOISE = /* glsl */ `
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return vnoise(p)*.55+vnoise(p*2.3+7.1)*.3+vnoise(p*5.1+3.7)*.15; }`;

/** A lawn drawn blade by blade: colour plus normal/roughness, tiling every 4 m. */
function lawnPixels(S) {
  const c = new OffscreenCanvas(S, S),
    g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#535c36';
  g.fillRect(0, 0, S, S);
  let s = 9;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647,
    k = S / 1024;
  for (let i = 0; i < 46000; i++) {
    const x = r() * S,
      y = r() * S,
      a = r() * 6.283,
      l = (5 + r() * 12) * k,
      t = r();
    g.strokeStyle = `hsl(${70 + r() * 20} ${22 + r() * 16}% ${15 + t * 21}%)`;
    g.lineWidth = (0.8 + r()) * k;
    for (const ox of [0, x < 20 ? S : x > S - 20 ? -S : 0])
      for (const oy of [0, y < 20 ? S : y > S - 20 ? -S : 0]) {
        if ((ox && !oy && 0) || 0) continue;
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.quadraticCurveTo(x + ox + Math.cos(a) * l * 0.6, y + oy + Math.sin(a) * l * 0.6, x + ox + Math.cos(a + 0.5) * l, y + oy + Math.sin(a + 0.5) * l);
        g.stroke();
      }
  }
  const col = g.getImageData(0, 0, S, S).data,
    n = new Uint8ClampedArray(S * S * 4),
    lum = (x, y) => {
      const i = (((y + S) % S) * S + ((x + S) % S)) * 4;
      return col[i] + col[i + 1];
    };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      n[i] = 128 + (lum(x - 1, y) - lum(x + 1, y)) * 0.55;
      n[i + 1] = 128 + (lum(x, y + 1) - lum(x, y - 1)) * 0.55;
      n[i + 2] = 225;
      n[i + 3] = 255;
    }
  return [col, n];
}

export async function loadSurface(base, renderer, S = 1024, progress = () => {}) {
  const man = await (await fetch(base + 'tex/manifest.json')).json(),
    N = LAYERS.length,
    col = new Uint8Array(S * S * 4 * N),
    nor = new Uint8Array(S * S * 4 * N),
    size = [],
    mean = [];
  let done = 0;
  const px = async (url) => {
    const b = await createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: S, resizeHeight: S, colorSpaceConversion: 'none' });
    const g = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true });
    g.drawImage(b, 0, 0);
    b.close();
    return g.getImageData(0, 0, S, S).data;
  };
  await Promise.all(
    LAYERS.map(async (n, i) => {
      if (n === 'lawn') {
        const [a, b] = lawnPixels(S);
        col.set(a, i * S * S * 4);
        nor.set(b, i * S * S * 4);
        size[i] = 4;
        mean[i] = new THREE.Vector3(0.085, 0.115, 0.025);
      } else if (n === 'plain') {
        col.fill(255, i * S * S * 4, (i + 1) * S * S * 4);
        for (let k = 0; k < S * S; k++) {
          const o = (i * S * S + k) * 4;
          nor[o] = nor[o + 1] = 128;
          nor[o + 2] = 150;
          nor[o + 3] = 255;
        }
        size[i] = 2;
        mean[i] = new THREE.Vector3(1, 1, 1);
      } else {
        const [a, b] = await Promise.all([px(`${base}tex/${n}.webp`), px(`${base}tex/${n}_n.webp`)]);
        col.set(a, i * S * S * 4);
        nor.set(b, i * S * S * 4);
        size[i] = man[n].size[0];
        const c = new THREE.Color().setRGB(...man[n].mean.map((v) => v / 255), THREE.SRGBColorSpace);
        mean[i] = new THREE.Vector3(c.r, c.g, c.b);
      }
      progress(++done / N);
    }),
  );
  const tex = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, S, S, N);
    t.format = THREE.RGBAFormat;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    t.onUpdate = () => {
      t.image.data = null;
      t.onUpdate = null;
    };
    return t;
  };
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, { tCol: { value: tex(col, true) }, tNor: { value: tex(nor, false) }, uSize: { value: size }, uMean: { value: mean } });
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec2 suv; attribute float layer; attribute vec4 tint; varying vec2 vSuv; flat varying float vLayer; varying vec4 vTint; varying vec3 vW; varying vec3 vWN;`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSuv=suv; vLayer=layer; vTint=tint; vW=(modelMatrix*vec4(position,1.)).xyz; vWN=normal;`);
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nprecision highp sampler2DArray;\nuniform sampler2DArray tCol,tNor; uniform float uSize[${N}]; uniform vec3 uMean[${N}]; uniform float uWet;\nvarying vec2 vSuv; flat varying float vLayer; varying vec4 vTint; varying vec3 vW; varying vec3 vWN;\nvec3 gNor;${NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `
        int li=int(vLayer+.5); vec2 q=vSuv/uSize[li]; float up=step(.6,vWN.y);
        vec4 c0=texture(tCol,vec3(q,vLayer)); gNor=texture(tNor,vec3(q,vLayer)).xyz;
        if(up>.5&&li>=20){ // break up tiling on the ground with a second, rotated sample
          vec2 q2=mat2(.8,.6,-.6,.8)*q*.73+.37; float k=smoothstep(.35,.65,vnoise(vW.xz*.21)); if(li!=22&&li!=23&&li!=24&&li!=25){ c0=mix(c0,texture(tCol,vec3(q2,vLayer)),k); gNor=mix(gNor,texture(tNor,vec3(q2,vLayer)).xyz,k);} }
        vec3 base=mix(c0.rgb*vTint.rgb/max(vec3(.02),mix(vec3(1.),vTint.rgb,0.)),c0.rgb,0.);
        vec3 rec=vTint.rgb*c0.rgb/uMean[li]; base=mix(c0.rgb,rec,vTint.a);
        float n1=fbm(vW.xz*.09+vW.y*.05), n2=fbm(vec2(vSuv.x*.9,vSuv.y*.23)+vLayer);
        if(up<.5&&li<20){ // weathering: rain streaks and splash-back at the foot of the wall
          base*=mix(.86,1.08,n1)*mix(.9,1.05,n2); base*=mix(.72,1.,smoothstep(0.,.9,vSuv.y+n2*.5)); }
        else if(li==21){ float w=fbm(vW.xz*.35); base*=mix(.8,1.18,w)*mix(.9,1.06,smoothstep(.35,.65,vnoise(vW.xz*vec2(.05,.11)+7.))); }
        else if(li==28){ base*=mix(vec3(.8,.88,.72),vec3(1.22,1.12,1.1),fbm(vW.xz*.06))*mix(.82,1.12,fbm(vW.xz*.7)); }
        else if(li==22){ vec2 sl=vSuv/1.52, f=abs(fract(sl)-.5); float w=fwidth(sl.x)+fwidth(sl.y), j=smoothstep(.5-.012-w,.5-.004,max(f.x,f.y)); base*=mix(.88,1.1,h21(floor(sl)))*mix(1.,.6,j*(1.-smoothstep(.1,.5,w)))*mix(.8,1.1,fbm(vW.xz*.5)); }
        else base*=mix(.74,1.14,fbm(vW.xz*.4));
        diffuseColor.rgb*=base;`,
      )
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor=clamp(gNor.z*mix(1.05,.35,uWet*step(.6,vWN.y)),.08,1.);`)
      .replace(
        '#include <normal_fragment_maps>',
        `{ vec3 dp1=dFdx(-vViewPosition),dp2=dFdy(-vViewPosition); vec2 d1=dFdx(vSuv),d2=dFdy(vSuv); vec3 p2=cross(dp2,normal),p1=cross(normal,dp1); vec3 T=p2*d1.x+p1*d2.x,B=p2*d1.y+p1*d2.y; float im=max(dot(T,T),dot(B,B)); if(im>0.){ im=inversesqrt(im); vec2 nxy=(gNor.xy*2.-1.)*1.15*mix(1.,.3,uWet*step(.6,vWN.y)); normal=normalize(T*im*nxy.x+B*im*nxy.y+normal*sqrt(max(.05,1.-dot(nxy,nxy)))); } }`,
      );
  };
  return mat;
}

/** Painted wood, iron, stone trim, fabric... everything modeled in Blender. Two tints per instance: paint and stone. */
export function kitMaterial() {
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 kcol; attribute vec4 kpbr; attribute vec3 iPaint; attribute vec3 iStone; varying vec3 vK; varying vec4 vP; varying vec3 vW;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvK=kpbr.z>1.5?kcol*iStone:kpbr.z>.5?kcol*iPaint:kcol; vP=kpbr; vW=position;\n#ifdef USE_INSTANCING\nvW=(instanceMatrix*vec4(position,1.)).xyz;\n#endif',
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vK; varying vec4 vP; varying vec3 vW; uniform float uNight;${NOISE}`)
      .replace('#include <map_fragment>', 'float kn=fbm(vW.xz*1.7+vW.y*2.3); diffuseColor.rgb*=vK*mix(.84,1.1,kn);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(vP.x*mix(.9,1.12,kn),.04,1.);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=vP.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=vK*vP.w*mix(.05,14.,uNight);');
  };
  return m;
}

/** Window glass with furnished rooms behind it (interior mapping): real parallax, curtains, lights at night. */
export function glassMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.06, metalness: 0, envMapIntensity: 1.25, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 aRoom; attribute vec2 iSeed; varying vec3 vL; varying vec3 vD; flat varying vec4 vRoom; flat varying vec2 vSeed;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRoom=aRoom; vSeed=iSeed; mat4 iM=mat4(1.);
        #ifdef USE_INSTANCING
        iM=instanceMatrix;
        #endif
        vec3 sc=vec3(length(iM[0].xyz),length(iM[1].xyz),length(iM[2].xyz)); vec3 wp=(iM*vec4(position,1.)).xyz; vec3 dw=wp-cameraPosition;
        vD=vec3(dot(dw,iM[0].xyz)/sc.x,dot(dw,iM[1].xyz)/sc.y,dot(dw,iM[2].xyz)/sc.z); vL=position*sc;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      varying vec3 vL; varying vec3 vD; flat varying vec4 vRoom; flat varying vec2 vSeed; uniform float uDay,uNight;${NOISE}
      vec3 pal(float t){ vec3 c=.5+.5*cos(6.283*(vec3(0.,.33,.67)+t)); return mix(vec3(dot(c,vec3(.33))),c,.45)*mix(vec3(1.),vec3(1.1,.95,.75),.6)*(.45+.75*fract(t*7.3)); }
      vec3 goods(float t){ vec3 c=pal(t); return mix(vec3(dot(c,vec3(.33))),c,.55)*vec3(1.05,.96,.84); }
      vec3 room(vec3 p, vec3 d, out float lit){
        float s=vSeed.x, shop=vRoom.w; float hw=vRoom.x, fl=vRoom.y, dep=vRoom.z, H=shop>.5?3.5:2.75; float ox=(h21(vec2(s,3.1))-.5)*(shop>.5?0.:1.1);
        p.x-=ox; d=normalize(d); d.z=min(d.z,-.02);
        vec3 t; t.x=((d.x>0.?hw:-hw)-p.x)/(abs(d.x)<1e-4?1e-4*(d.x>0.?1.:-1.):d.x); t.y=((d.y>0.?fl+H:fl)-p.y)/(abs(d.y)<1e-4?1e-4*(d.y>0.?1.:-1.):d.y); t.z=(-dep-p.z)/d.z;
        t=max(t,vec3(0.)); float m=min(t.x,min(t.y,t.z)); vec3 h=p+d*m; float k=h21(vec2(s,7.7)); vec3 wall=mix(vec3(.74,.70,.62),mix(vec3(.55,.6,.58),vec3(.72,.55,.42),h21(vec2(s,1.3))),k*.7); vec3 c;
        float dz=-h.z/dep;
        if(m==t.y){ if(d.y>0.){ c=vec3(.82,.8,.76); vec2 g=abs(fract(vec2(h.x*.55,h.z*.4))-.5); if(shop>.5&&max(g.x,g.y)<.09) c=vec3(3.2,2.9,2.3); } else { c=mix(vec3(.33,.2,.11),vec3(.5,.42,.34),step(.5,h21(vec2(s,9.))))*(.8+.35*h21(floor(vec2(h.x*7.,h.z*.8)))); vec2 r=abs(vec2(h.x,h.z+dep*.5)); if(shop<.5&&r.x<1.&&r.y<.9) c=mix(vec3(.4,.12,.1),pal(k)*.4,.5); } }
        else if(m==t.z){ c=wall; vec2 u=vec2(h.x,h.y-fl); if(shop>.5){ float sh=floor(u.y/.42), it=floor(h.x*9.+sh*3.7), hh=.35+.55*h21(vec2(it*1.7,sh+s)), fy=fract(u.y/.42); c=u.y<2.1?mix(vec3(.13,.09,.06),goods(h21(vec2(floor(it*.5),sh+s)))*(.16+.2*h21(vec2(it,s)))+.05,step(.1,fy)*step(fy,hh)):wall*.8; }
          else { float dx=abs(u.x-(k-.5)*2.); if(dx<.45&&u.y<2.05) c=vec3(.42,.36,.3); vec2 pc=abs(u-vec2((h21(vec2(s,5.))-.5)*2.2,1.55)); if(max(pc.x*.8,pc.y)<.34) c=max(pc.x*.8,pc.y)>.3?vec3(.1,.08,.06):pal(h21(vec2(s,6.)))*.5+.1; if(u.y<.8&&abs(u.x+k-.5)<1.1) c=mix(vec3(.25,.27,.3),pal(k+.3)*.35,.6); } }
        else { c=wall*(d.x>0.?.86:.95); vec2 u=vec2(h.z,h.y-fl); if(shop>.5&&u.y<2.1){ float sh=floor(u.y/.42), it=floor(u.x*8.), fy=fract(u.y/.42); c=mix(vec3(.14,.1,.07),goods(h21(vec2(floor(it*.5),sh+s+4.)))*(.16+.2*h21(vec2(it,s)))+.05,step(.1,fy)*step(fy,.35+.55*h21(vec2(it,sh)))); } else if(k>.55&&u.y<2.&&fract(u.x*.4+k)<.5){ c=mix(vec3(.2,.13,.08),pal(h21(floor(vec2(u.x*16.,u.y/.34))+s))*.45,step(.12,fract(u.y/.34))); } }
        // a piece of furniture in front of the back wall
        float tf=(-dep*.42-p.z)/d.z; if(tf>0.&&tf<m){ vec3 f=p+d*tf; float y=f.y-fl; float q=shop>.5?step(y,1.02+.12*step(.5,fract(f.x*1.3+s))):step(y,.78-.36*step(.75,abs(f.x-(k-.5)*1.4)))*step(abs(f.x-(k-.5)*1.4),1.05); if(q>.5&&(shop<.5||fract(f.x*.23+s)<.62)){ c=shop>.5?mix(vec3(.3,.2,.13),goods(h21(vec2(floor(f.x*3.),s)))*.34+.1,step(.55,y)):mix(vec3(.24,.26,.29),pal(k+.1)*.4+.08,.55); dz=.42; } }
        lit=1.; float day=mix(1.15,.16,smoothstep(0.,1.,dz)); float on=shop>.5?1.:step(h21(vec2(s,vSeed.y+2.)),.55); vec3 warm=mix(vec3(1.,.66,.34),vec3(1.,.82,.6),h21(vec2(s,8.)));
        return c*(day*uDay*.34+(shop>.5?.2*uDay:0.)+on*warm*uNight*(shop>.5?2.2:2.6)*(1.15-.5*dz)+uNight*.012);
      }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `
        { float lit; vec3 p=vL, d=vD; float s=vSeed.x; vec3 col=room(vec3(p.x,p.y,0.),d,lit); if(vRoom.w<.5){
            float hw=vRoom.x*.5, cu=h21(vec2(s,11.)), x=p.x; float blind=h21(vec2(s,12.)); float top=vSeed.y; float fold=.8+.2*sin(x*55.+s*9.); vec3 cc=mix(vec3(.8,.77,.7),pal(cu)*.4+.4,.25)*fold; float glow=step(h21(vec2(s,vSeed.y+2.)),.55); vec3 bl=cc*(.42*uDay+uNight*glow*vec3(1.,.72,.42)*.85);
            if(cu>.35){ float w=mix(.12,.36,h21(vec2(s,13.))); if(abs(x)>top*(1.-w)) col=mix(col,bl,.96); } if(blind>.52){ float y=fract(blind*7.)*.75; if(p.y>1.9-y*1.2) col=mix(col,bl*(.92+.08*step(.5,fract(p.y*22.))),.97); } }
          totalEmissiveRadiance+=col; }`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\nmaterial.diffuseColor=vec3(0.); material.diffuseContribution=vec3(0.); material.specularColor=vec3(.115); material.specularColorBlended=vec3(.115);',
      );
  };
  return m;
}

/** Leaves: cut-out cards with light shining through them and a little wind. */
export function leafMaterial(map) {
  const m = new THREE.MeshStandardMaterial({
    map,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.72,
    metalness: 0,
    envMapIntensity: 0.7,
  });
  const wind = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; attribute vec3 iTint; varying vec3 vIT;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvIT=iTint;\n#ifdef USE_INSTANCING\n{ vec3 o=instanceMatrix[3].xyz; float a=uTime*1.3+o.x*.3+o.z*.2; transformed.xz+=vec2(sin(a+position.y*.5),cos(a*.8+position.x))*.018*position.y*.35+sin(uTime*4.+position.yx*3.)*.012; }\n#endif`,
      );
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    wind(s);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir,uSunCol; varying vec3 vIT;')
      .replace('#include <normal_fragment_begin>', 'float faceDirection=1.; vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb*=vIT*vec3(1.12,1.04,.72); { vec2 dx=dFdx(vMapUv*512.),dy=dFdy(vMapUv*512.); diffuseColor.a*=1.+max(0.,.5*log2(max(dot(dx,dx),dot(dy,dy))))*.38; }',
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>\n{ vec3 sd=normalize((viewMatrix*vec4(uSunDir,0.)).xyz); float back=pow(clamp(dot(-geometryViewDir,sd),0.,1.),2.)*.5+.16; reflectedLight.directDiffuse+=diffuseColor.rgb*vec3(1.1,1.25,.5)*uSunCol*back*clamp(vColor.r*1.2-.25,0.,1.)*.35; }`,
      );
  };
  return m;
}
export const hex = (h) => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};
