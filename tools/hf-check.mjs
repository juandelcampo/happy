import R from '@dimforge/rapier3d-compat';
await R.init();
const w = new R.World({x:0,y:-9.81,z:0});
const nr=4, nc=2; // rows subdivisions, cols subdivisions
const h=new Float32Array((nr+1)*(nc+1));
// mark: value = 10*i + j, test index i + j*(nr+1)
for(let i=0;i<=nr;i++)for(let j=0;j<=nc;j++)h[i+j*(nr+1)]=i; // height = row index
const c=w.createCollider(R.ColliderDesc.heightfield(nr,nc,h,{x:40,y:1,z:20}));
w.step();
for (const [x,z] of [[-19,0],[19,0],[0,-9],[0,9]]) {
  const hit=w.castRay(new R.Ray({x,y:50,z},{x:0,y:-1,z:0}),100,true);
  console.log(x,z,'->',50-hit.timeOfImpact);
}
console.log(Object.keys(R.HeightFieldFlags||{}));
