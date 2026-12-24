import test from 'node:test';
import assert from 'node:assert/strict';
import { createDomeProjector, direction, projectDome, projectGuide } from '../themes/stargazer-starfield/source/js/starfield/dome.js';
import { skyProjection } from '../themes/stargazer-starfield/source/js/starfield/camera-bounds.js';

test('a prepared drawing pass retains exact single-point projections across camera and lens changes', () => {
  const points = Array.from({ length: 160 }, (_, i) => direction(i * 2.399963, -.8 + i / 100, 6000));
  for (const [width, height] of [[390, 844], [640, 360], [1440, 900]]) {
    for (const zoom of [.36, .72, 1, 1.55, 2.8]) for (const yaw of [-3, 0, .7, 4]) for (const pitch of [.1, .43, 1.45]) {
      const camera = { x: -180, y: -50, z: -420, yaw, pitch, zoom };
      const settings = skyProjection(width, height, zoom);
      const project = createDomeProjector(camera, settings);
      for (const point of points) assert.deepEqual(project(point), projectDome(point, camera, settings));
    }
  }
  const project = createDomeProjector({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, { cx: 0, cy: 0, focal: 1 });
  assert.equal(project({ x: 0, y: 0, z: 24 }), null);
  assert.notEqual(project({ x: 0, y: 0, z: 24.000001 }), null);
});

test('the selection guide follows the star to the correct edge, including behind the camera', () => {
  const camera = { x: 30, y: -25, z: 80, yaw: 0, pitch: 0 };
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390]]) {
    const settings = skyProjection(width, height, 1.55);
    const guide = (x, y, z) => projectGuide({ x: x + camera.x, y: y + camera.y, z: z + camera.z },
      camera, settings, width, height);
    const center = guide(0, 0, 6000);
    assert.equal(center.x, settings.cx);
    assert.equal(center.y, settings.cy);
    assert.equal(center.offscreen, false);
    for (const depth of [100, 24, 0, -6000]) {
      const left = guide(-1000, 0, depth), right = guide(1000, 0, depth);
      const up = guide(0, 1000, depth), down = guide(0, -1000, depth);
      assert.ok(left.x > 0 && left.x < 24 && right.x < width && right.x > width - 24);
      assert.ok(up.y > 0 && up.y < 24 && down.y < height && down.y > height - 24);
      for (const point of [left, right, up, down, guide(2300, -4800, depth), guide(0, 0, -6000)]) {
        assert.ok(point.offscreen && point.x > 0 && point.x < width && point.y > 0 && point.y < height);
      }
    }
  }
});
