export type Point={x:number;y:number};
export type InkPaths={lines?:Array<Array<number|null>>;points:number[][]};
type Interval=[number,number];
type Cubic=[Point,Point,Point,Point];
const epsilon=1e-8;
const mix=(a:Point,b:Point,t:number):Point=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
function merge(intervals:Interval[]):Interval[]{
 const result:Interval[]=[];
 for(const [start,end] of intervals.sort((a,b)=>a[0]-b[0])){
  const lo=Math.max(0,start),hi=Math.min(1,end);if(hi-lo<epsilon)continue;
  const previous=result.at(-1);if(previous&&lo<=previous[1]+epsilon)previous[1]=Math.max(previous[1],hi);else result.push([lo,hi]);
 }
 return result;
}
function linearBand(origin:number,delta:number,min:number,max:number):Interval|null{
 if(Math.abs(delta)<epsilon)return origin>=min&&origin<=max?[0,1]:null;
 const a=(min-origin)/delta,b=(max-origin)/delta;return [Math.min(a,b),Math.max(a,b)];
}
function circleInterval(a:Point,b:Point,center:Point,radius:number):Interval|null{
 const dx=b.x-a.x,dy=b.y-a.y,x=a.x-center.x,y=a.y-center.y,A=dx*dx+dy*dy;
 if(A<epsilon)return x*x+y*y<=radius*radius?[0,1]:null;
 const B=2*(x*dx+y*dy),C=x*x+y*y-radius*radius,D=B*B-4*A*C;
 if(D<=0)return null;const root=Math.sqrt(D);return [(-B-root)/(2*A),(-B+root)/(2*A)];
}
// A swept circular eraser is a capsule, including the space between events.
function capsuleIntervals(a:Point,b:Point,start:Point,end:Point,radius:number):Interval[]{
 const result:Interval[]=[];
 for(const center of [start,end]){const interval=circleInterval(a,b,center,radius);if(interval)result.push(interval);}
 const length=distance(start,end);if(length<epsilon)return result;
 const ux=(end.x-start.x)/length,uy=(end.y-start.y)/length,dx=b.x-a.x,dy=b.y-a.y;
 const along=linearBand((a.x-start.x)*ux+(a.y-start.y)*uy,dx*ux+dy*uy,0,length);
 const across=linearBand((a.x-start.x)*-uy+(a.y-start.y)*ux,-dx*uy+dy*ux,-radius,radius);
 if(along&&across)result.push([Math.max(along[0],across[0]),Math.min(along[1],across[1])]);
 return result;
}
function split(curve:Cubic,t:number):[Cubic,Cubic]{
 const [a,b,c,d]=curve,ab=mix(a,b,t),bc=mix(b,c,t),cd=mix(c,d,t),abc=mix(ab,bc,t),bcd=mix(bc,cd,t),middle=mix(abc,bcd,t);
 return [[a,ab,abc,middle],[middle,bcd,cd,d]];
}
function part(curve:Cubic,start:number,end:number):Cubic{
 const left=end>=1?curve:split(curve,end)[0];return start<=0?left:split(left,start/end)[1];
}
function flatten(curve:Cubic,tolerance:number):Array<{point:Point;t:number}>{
 const result=[{point:curve[0],t:0}];
 function visit(value:Cubic,start:number,end:number,depth:number){
  const [a,b,c,d]=value,dx=d.x-a.x,dy=d.y-a.y,length=Math.hypot(dx,dy);
  const flat=length<epsilon?Math.max(distance(a,b),distance(a,c)):Math.max(Math.abs(dx*(a.y-b.y)-(a.x-b.x)*dy),Math.abs(dx*(a.y-c.y)-(a.x-c.x)*dy))/length;
  // Also split collinear curves that double back, to preserve their traversal.
  const excess=distance(a,b)+distance(b,c)+distance(c,d)-length;
  const parameterError=Math.max(distance(b,mix(a,d,1/3)),distance(c,mix(a,d,2/3)));
  if(depth>=16||flat<=tolerance&&excess<=tolerance&&parameterError<=tolerance){result.push({point:d,t:end});return;}
  const [left,right]=split(value,.5),middle=(start+end)/2;visit(left,start,middle,depth+1);visit(right,middle,end,depth+1);
 }
 visit(curve,0,1,0);return result;
}
function linesFromPoints(points:number[]):Array<number|null>{
 const result:Array<number|null>=[];for(let i=0;i<points.length;i+=2)result.push(null,null,null,null,points[i],points[i+1]);return result;
}
function pointsFromLine(line:Array<number|null>,tolerance:number):number[]{
 const points=[Number(line[4]),Number(line[5])];let from={x:points[0],y:points[1]};
 for(let i=6;i<line.length;i+=6){const end={x:Number(line[i+4]),y:Number(line[i+5])};
  if(line[i]==null||!Number.isFinite(line[i]))points.push(end.x,end.y);
  else for(const {point} of flatten([from,{x:Number(line[i]),y:Number(line[i+1])},{x:Number(line[i+2]),y:Number(line[i+3])},end],tolerance).slice(1))points.push(point.x,point.y);
  from=end;
 }
 return points;
}
/** Cut Ink curves in PDF coordinates. Untouched curves retain their exact
 * controls; affected curves use de Casteljau subdivision, not a white overlay. */
export function eraseInkPaths(paths:InkPaths,eraser:Point[],radius:number):{changed:boolean;paths:InkPaths}{
 if(!eraser.length||!Number.isFinite(radius)||radius<=0)return {changed:false,paths};
 const sweeps=eraser.map((point,index)=>[index?eraser[index-1]:point,point] as const),tolerance=Math.min(.025,radius/32);
 const output:Array<Array<number|null>>=[],outputPoints:number[][]=[];let changed=false;
 const lines=paths.lines??paths.points.map(linesFromPoints);
 for(let lineIndex=0;lineIndex<lines.length;lineIndex++){
  const line=lines[lineIndex];if(line.length<6)continue;
  let from={x:Number(line[4]),y:Number(line[5])},current:Array<number|null>|null=null,lineChanged=false;
  const pieces:Array<Array<number|null>>=[];
  const append=(curve:Cubic,isLine:boolean)=>{
   const [a,b,c,d]=curve;
   if(!current||distance({x:Number(current.at(-2)),y:Number(current.at(-1))},a)>epsilon){current=[null,null,null,null,a.x,a.y];pieces.push(current);}
   current.push(...(isLine?[null,null,null,null,d.x,d.y]:[b.x,b.y,c.x,c.y,d.x,d.y]));
  };
  if(line.length===6){
   const hit=sweeps.some(([a,b])=>capsuleIntervals(from,from,a,b,radius).some(([lo,hi])=>Math.min(hi,1)-Math.max(lo,0)>epsilon));
   if(hit){changed=true;continue;}output.push(line);outputPoints.push(paths.points[lineIndex]);continue;
  }
  for(let index=6;index<line.length;index+=6){
   const end={x:Number(line[index+4]),y:Number(line[index+5])},isLine=line[index]==null||!Number.isFinite(line[index]);
   const curve:Cubic=isLine?[from,mix(from,end,1/3),mix(from,end,2/3),end]:[from,{x:Number(line[index]),y:Number(line[index+1])},{x:Number(line[index+2]),y:Number(line[index+3])},end];
   const samples=isLine?[{point:from,t:0},{point:end,t:1}]:flatten(curve,tolerance),intervals:Interval[]=[];
   for(let i=1;i<samples.length;i++){
    const a=samples[i-1],b=samples[i];
    const hits=merge(sweeps.flatMap(([start,finish])=>capsuleIntervals(a.point,b.point,start,finish,radius)));
    for(const [lo,hi] of hits)intervals.push([a.t+(b.t-a.t)*lo,a.t+(b.t-a.t)*hi]);
   }
   const erased=merge(intervals);let cursor=0;
   for(const [start,finish] of erased){if(start>cursor+epsilon)append(part(curve,cursor,start),isLine);current=null;cursor=finish;}
   if(cursor<1-epsilon)append(part(curve,cursor,1),isLine);
   if(erased.length)lineChanged=changed=true;
   from=end;
  }
  if(!lineChanged){output.push(line);outputPoints.push(paths.points[lineIndex]);}
  else for(const piece of pieces){output.push(piece);outputPoints.push(pointsFromLine(piece,tolerance));}
 }
 return changed?{changed:true,paths:{lines:output,points:outputPoints}}:{changed:false,paths};
}
