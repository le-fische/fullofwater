// Monza local metres, north = -z. Points traced against Esri World Imagery.
// The 600-unit frames are cropped overhead views, not runtime image assets.
import { buildPolygonBounds, isPointInPolygons } from '../../common/circuit-features';

type Point = [number, number];
type Ground = 'asphalt' | 'grass' | 'gravel';
type Ink = Ground | 'white' | 'green' | 'red' | 'yellow';
interface Shape { ink: Ink; points: Point[]; width: number }
interface Panel { bounds: [number, number, number, number]; shapes: Shape[] }
export const monzaPanels: Panel[] = [];
function frame(cx: number, cz: number, span: number, bounds: Panel['bounds']) {
  const shapes: Shape[] = [];
  monzaPanels.push({ bounds, shapes });
  return (ink: Ink, coords: Point[], width = 0) => {
    const points = coords.map(([x,y]): Point => [cx+(x-300)*span/600, cz+(y-300)*span/600]);
    shapes.push({ ink, points, width });
  };
}

// Rettifilo. Leave a grass island between the bypass and the returning leg.
const t1 = frame(90,-1080,300,[42,-1224,124,-1043]);
t1('grass', [[210,20],[293,20],[342,287],[310,322],[223,322]]);
t1('asphalt', [[237,370],[250,300],[255,250],[270,57],[279,26],[288,87],[273,278],[271,311],[290,317],[290,370]]);
t1('asphalt', [[268,315],[304,300],[334,279],[340,323],[305,333]]);
t1('green', [[270,312],[300,302],[315,325],[290,316]]);
t1('green', [[317,325],[336,310],[329,320]]);
t1('white', [[250,365],[255,253],[269,69],[277,30]], .18);
t1('white', [[271,311],[274,248],[285,101],[281,57]], .18);
for (const [x,y,dir] of [[260,196,1],[280,167,-1],[264,136,1],[284,108,-1]]) {
  for (let j=0;j<4;j++) {
    const u=x+j*dir*2.6;
    t1('white', [[u,y],[u+dir*1.65,y]], .45);
  }
}

// Roggia. Double dogleg, transverse blocks, directional arrow and outer guide.
const rog = frame(850,-1710,300,[800,-1757,939,-1673]);
rog('asphalt', [[202,357],[247,270],[465,219],[412,270],[370,362],[257,362]]);
rog('green', [[210,357],[246,275],[278,267],[436,229],[383,247],[267,277],[231,364]]);
rog('yellow', [[228,337],[342,332],[360,329],[375,310],[397,264],[439,229]], .22);
for (const dy of [-3,3]) {
  rog('white', [[245,325+dy],[312,313+dy],[318,310+dy],[316,303+dy],[320,300+dy],[383,289+dy]], .48);
}
rog('white', [[248,325],[311,313],[317,310],[315,303],[319,300],[383,289]], .2);
for (let i=0;i<5;i++) rog('white', [[337+i*4.6,301-i*.8],[339+i*4.6,305-i*.8]], .72);
rog('white', [[345,332],[352,328],[351,326],[366,319],[357,330],[355,328]], 0);
rog('white', [[340,310],[355,307],[361,316],[355,312],[340,314],[340,310]], .31);

// Ascari access road behind the gravel. The merge tapers into the exit kerb.
const asc = frame(350,-780,300,[283,-866,368,-634]);
asc('grass', [[233,339],[335,363],[272,442],[225,457]]);
asc('asphalt', [[233,204],[245,197],[251,201],[234,446],[273,445],[231,494],[210,550],[203,547]]);
asc('white', [[234,215],[207,509]], .18);
asc('white', [[251,217],[233,449],[269,446]], .18);
asc('white', [[202,546],[215,495],[229,470],[260,448]], .22);

// Curva Alboreto. A flared tricolour apron with gravel beyond its straight edge.
const alb = frame(140,285,260,[31,256,229,407]);
alb('gravel', [[8,269],[198,448],[316,489],[465,463],[465,599],[9,599]]);
alb('asphalt', [[172,438],[316,425],[465,319],[474,356],[469,480],[375,495],[292,497],[173,460]]);
alb('green', [[302,497],[343,464],[424,409],[481,319],[362,497]]);
alb('white', [[362,497],[479,333],[416,489]]);
alb('red', [[416,489],[479,333],[465,480]]);
alb('white', [[174,459],[225,475],[300,485],[315,497],[361,497],[417,489],[465,480]], .18);

// Paint inherits grip from the bed underneath. Later beds cover earlier ones.
const beds = monzaPanels.flatMap(panel => panel.shapes.filter(s =>
  s.ink === 'grass' || s.ink === 'gravel' || s.ink === 'asphalt'
).map(s => ({ type: s.ink as Ground, bounds: buildPolygonBounds([s.points]) }))).reverse();

export function monzaRunoffAt(x: number, z: number): Ground | undefined {
  for (const bed of beds) if (isPointInPolygons(x, z, bed.bounds)) return bed.type;
  return undefined;
}
