import { Color, Material } from 'cc';

export function standardMaterial(base: Material, name: string, color: Color, roughness = 0.82): Material {
  const material = new Material();
  material.copy(base);
  material.name = name;
  material.setProperty('mainColor', color);
  material.setProperty('roughness', roughness);
  material.setProperty('metallic', 0.02);
  return material;
}

export function translucentMaterial(base: Material, name: string, color: Color): Material {
  const material = new Material();
  material.copy(base);
  material.name = name;
  material.setProperty('mainColor', color);
  return material;
}
