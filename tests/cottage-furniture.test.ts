import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { catalog } from '../src/config/catalog';
import { cottageFurniture, furnitureCollections } from '../src/config/cottage-furniture';
import { createFurnitureModel, disposeFurnitureModel } from '../src/features/home/FurnitureModels';
import { walkingObstacles } from '../src/room/player-movement';
import type { ItemRecord, RoomRecord } from '../src/storage/db';

describe('小屋模型合集', () => {
  it('每件可购买家具都有有限几何体，落在地面并符合实际占地', () => {
    expect(new Set(catalog.map(item => item.id)).size).toBe(catalog.length);
    expect(new Set(cottageFurniture.map(item => item.collection))).toEqual(new Set(furnitureCollections));
    for (const item of catalog.filter(item => item.width > 0)) {
      const model = createFurnitureModel(item.id), bounds = new THREE.Box3().setFromObject(model), size = bounds.getSize(new THREE.Vector3());
      expect(size.toArray().every(Number.isFinite), item.id).toBe(true);
      expect(size.x, item.id).toBeGreaterThan(0);
      expect(size.y, item.id).toBeGreaterThan(0);
      expect(size.z, item.id).toBeGreaterThan(0);
      expect(size.x, item.id).toBeLessThanOrEqual(item.width * .9 + .00001);
      expect(size.z, item.id).toBeLessThanOrEqual(item.height * .9 + .00001);
      expect(bounds.min.y, item.id).toBeCloseTo(0, 5);
      expect(model.children.length, item.id).toBeLessThan(24);
      expect(model.userData.catalogId).toBe(item.id);
      disposeFurnitureModel(model);
    }
  });

  it('保存的 GLB 2.0 包含完整目录与内嵌材质，不依赖外部图片或网格', () => {
    const data = readFileSync('public/models/cottage-furniture.glb');
    expect(data.toString('ascii', 0, 4)).toBe('glTF');
    expect(data.readUInt32LE(4)).toBe(2);
    expect(data.readUInt32LE(8)).toBe(data.length);
    const jsonLength = data.readUInt32LE(12);
    const gltf = JSON.parse(data.toString('utf8', 20, 20 + jsonLength));
    const objects = catalog.filter(item => item.width > 0);
    const nodes = gltf.nodes.filter((node: { extras?: { catalogId?: string } }) => node.extras?.catalogId);
    expect(new Set(nodes.map((node: { extras: { catalogId: string } }) => node.extras.catalogId))).toEqual(new Set(objects.map(item => item.id)));
    expect(gltf.buffers).toHaveLength(1);
    expect(gltf.buffers[0].uri).toBeUndefined();
    expect(gltf.images ?? []).toHaveLength(0);
    for (const accessor of gltf.accessors) for (const value of [...(accessor.min ?? []), ...(accessor.max ?? [])]) expect(Number.isFinite(value)).toBe(true);
    for (const item of objects) expect(readFileSync(`public/models/previews/${item.id}.png`).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('人物可走过新地毯，仍然避开沙发与收纳家具', () => {
    const room = { width: 12, height: 10 } as RoomRecord;
    const make = (catalogId: string) => ({ id: catalogId, catalogId, state: 'placed', x: 3, y: 3, floorLevel: 2 } as ItemRecord);
    expect(walkingObstacles(room, [make('cottage-rug-olive'), make('cottage-round-rug'), make('cottage-sofa-olive')], 2)).toEqual([{ x: -2, z: -1.5, width: 1.8, depth: .9 }]);
  });
});
