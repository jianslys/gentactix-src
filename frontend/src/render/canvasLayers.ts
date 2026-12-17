// GenTactix V2 frontend · Canvas 2D 分层绘制函数统一出口（Layer 1..7 & Layer 9）
// 铁律：严禁渲染 8m 基础网格线！地形底图为连续预渲染图。

export {
  pxToWorld,
  worldToPx,
  type CameraView,
  type MapViewMode,
  type PlannedRouteOverlay,
  type RenderTransform,
} from './layers/transform';
export { renderLayer1BaseMap } from './layers/layer1BaseMap';
export { renderLayer2Destruction, renderLayer3AmbientOcclusion } from './layers/layer23Surface';
export { renderLayer4Entities } from './layers/layer4Entities';
export { renderLayer5Rings, renderLayer6Freehand, renderLayer7VfxA } from './layers/layer567Overlay';
