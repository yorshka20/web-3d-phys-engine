import { Vec3 } from '@ecs/types/types';
import { RgbaColor } from '@ecs/utils';
import { Ray3D } from '../base/ray3d';
import type {
  Intersection3D,
  SerializedCamera,
  SerializedEntity,
  SerializedLight,
} from '../base/types';

/**
 * A service class responsible for 3D shading and lighting calculations in the ray tracing worker.
 * This class encapsulates the core rendering logic, including color calculation, light contribution,
 * and ambient lighting application, to promote modularity and organization.
 */
export class ShadingService {
  static opacity = 100;
  /**
   * Calculates the final color of a pixel based on the closest intersection point, scene entities, lights, and camera.
   * This function applies material color, light contributions, and handles debugging information.
   * @param intersection The closest 3D intersection point data.
   * @param entities A list of all serialized entities in the scene.
   * @param lights A list of all serialized light sources in the scene.
   * @param camera The serialized camera data.
   * @returns The final RGBA color of the shaded pixel.
   */
  static shade3D(
    intersection: Intersection3D,
    entities: SerializedEntity[],
    lights: SerializedLight[],
    camera: SerializedCamera,
  ): RgbaColor {
    const finalColor: RgbaColor = { r: 0, g: 0, b: 0, a: ShadingService.opacity };

    // Get the actual entity color from material properties, fallback to default if not available
    const materialColor: RgbaColor = intersection.entity.material?.color || {
      r: 128,
      g: 128,
      b: 128,
      a: ShadingService.opacity,
    };

    for (const light of lights) {
      if (!light.enabled) continue;

      const lightContribution = ShadingService.calculateLightContribution(
        intersection,
        light,
        entities,
        materialColor,
      );

      // Debug: Log detailed light contribution for sparse pixels
      if (Math.random() < 0.01) {
        // Log ~1% of pixels for detailed light contribution
        const lightPos3D: Vec3 = [light.position[0], light.position[1], light.height];
        let lightDirection: Vec3;
        let distance: number;

        switch (light.type) {
          case 'directional': {
            // Ensure the light direction is normalized
            const dirLength = Math.sqrt(
              light.direction[0] ** 2 + light.direction[1] ** 2 + light.direction[2] ** 2,
            );
            const normalizedLightDir: Vec3 =
              dirLength > 0
                ? [
                    light.direction[0] / dirLength,
                    light.direction[1] / dirLength,
                    light.direction[2] / dirLength,
                  ]
                : [0, 0, 0];
            lightDirection = [
              -normalizedLightDir[0],
              -normalizedLightDir[1],
              -normalizedLightDir[2],
            ];
            distance = Infinity; // Directional lights have no distance falloff
            break;
          }
          case 'ambient': {
            // Ambient light contributes equally from all directions
            const ambientIntensity = light.intensity * 0.3; // Reduced ambient contribution
            finalColor.r += (materialColor.r * light.color.r * ambientIntensity) / 255;
            finalColor.g += (materialColor.g * light.color.g * ambientIntensity) / 255;
            finalColor.b += (materialColor.b * light.color.b * ambientIntensity) / 255;
            continue; // Skip further calculations for ambient light
          }
          case 'point':
          case 'spot':
          default: {
            const dx = lightPos3D[0] - intersection.point[0];
            const dy = lightPos3D[1] - intersection.point[1];
            const dz = lightPos3D[2] - intersection.point[2];
            distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

            if (distance === 0) lightDirection = [0, 0, 0];
            else lightDirection = [dx / distance, dy / distance, dz / distance];
            break;
          }
        }

        const dotProd = Math.max(
          0,
          intersection.normal[0] * lightDirection[0] +
            intersection.normal[1] * lightDirection[1] +
            intersection.normal[2] * lightDirection[2],
        );

        const shadowStatus = light.castShadows
          ? `(Shadowed: ${Ray3D.isInShadow3D(
              intersection.point,
              lightPos3D,
              entities,
              distance,
              intersection.entity,
            )})`
          : '';

        // console.log(
        //   `[Worker] Shading Debug at [${intersection.point[0].toFixed(1)}, ${intersection.point[1].toFixed(1)}, ${intersection.point[2].toFixed(1)}] for Light ${light.type}:
        //    Normal=[${intersection.normal[0].toFixed(2)}, ${intersection.normal[1].toFixed(2)}, ${intersection.normal[2].toFixed(2)}], LightDir=[${lightDirection[0].toFixed(2)}, ${lightDirection[1].toFixed(2)}, ${lightDirection[2].toFixed(2)}],
        //    DotProduct=${dotProd.toFixed(2)}, InitialIntensity=${light.intensity.toFixed(2)}, FinalContribution=${(lightContribution.r / materialColor.r).toFixed(2)} ${shadowStatus}`,
        // );
      }

      // Add light contribution
      finalColor.r += lightContribution.r;
      finalColor.g += lightContribution.g;
      finalColor.b += lightContribution.b;
    }

    // Add some ambient lighting to ensure visibility
    const ambient = 0.5; // Increased ambient lighting for debugging
    finalColor.r += materialColor.r * ambient;
    finalColor.g += materialColor.g * ambient;
    finalColor.b += materialColor.b * ambient;

    // Clamp colors to valid range
    finalColor.r = Math.min(255, Math.max(0, finalColor.r));
    finalColor.g = Math.min(255, Math.max(0, finalColor.g));
    finalColor.b = Math.min(255, Math.max(0, finalColor.b));

    return finalColor;
  }

  /**
   * Calculates the light contribution for a specific light source at an intersection point.
   * This function determines the intensity and color contribution from a single light, considering its type, distance attenuation, spot light effects, and shadows.
   * @param intersection The closest 3D intersection point data.
   * @param light The serialized light source data.
   * @param entities A list of all serialized entities in the scene (for shadow testing).
   * @param materialColor The base color of the material at the intersection point.
   * @returns The RGBA color contribution from this light source.
   */
  static calculateLightContribution(
    intersection: Intersection3D,
    light: SerializedLight,
    entities: SerializedEntity[],
    materialColor: RgbaColor,
  ): RgbaColor {
    const lightPos3D: Vec3 = [light.position[0], light.position[1], light.height];

    let lightDirection: Vec3;
    let distance: number;

    // Calculate light direction and distance based on light type
    switch (light.type) {
      case 'directional': {
        // Ensure the light direction is normalized
        const dirLength = Math.sqrt(
          light.direction[0] ** 2 + light.direction[1] ** 2 + light.direction[2] ** 2,
        );
        const normalizedLightDir: Vec3 =
          dirLength > 0
            ? [
                light.direction[0] / dirLength,
                light.direction[1] / dirLength,
                light.direction[2] / dirLength,
              ]
            : [0, 0, 0];
        lightDirection = [-normalizedLightDir[0], -normalizedLightDir[1], -normalizedLightDir[2]];
        distance = Infinity; // Directional lights have no distance falloff
        break;
      }
      case 'ambient': {
        // Ambient light contributes equally from all directions
        const ambientIntensity = light.intensity * 0.3; // Reduced ambient contribution
        return {
          r: (materialColor.r * light.color.r * ambientIntensity) / 255,
          g: (materialColor.g * light.color.g * ambientIntensity) / 255,
          b: (materialColor.b * light.color.b * ambientIntensity) / 255,
          a: ShadingService.opacity,
        };
      }
      case 'point':
      case 'spot':
      default: {
        const dx = lightPos3D[0] - intersection.point[0];
        const dy = lightPos3D[1] - intersection.point[1];
        const dz = lightPos3D[2] - intersection.point[2];
        distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

        if (distance === 0) return { r: 0, g: 0, b: 0, a: ShadingService.opacity };

        lightDirection = [dx / distance, dy / distance, dz / distance];
        break;
      }
    }

    // Calculate light intensity with distance attenuation
    let intensity = calculateLightIntensity(intersection.point, light, distance);

    if (intensity <= 0) {
      return { r: 0, g: 0, b: 0, a: ShadingService.opacity };
    }

    // Spot light cone check
    if (light.type === 'spot') {
      const spotFalloff = calculateSpotLightFalloff(lightDirection, light);
      intensity *= spotFalloff;

      if (intensity <= 0) {
        return { r: 0, g: 0, b: 0, a: ShadingService.opacity };
      }
    }

    // Shadow test (if light casts shadows)
    if (light.castShadows) {
      const inShadow = Ray3D.isInShadow3D(
        intersection.point,
        lightPos3D,
        entities,
        distance,
        intersection.entity,
      );
      if (inShadow) {
        return { r: 0, g: 0, b: 0, a: ShadingService.opacity };
      }
    }

    // Calculate diffuse lighting (Lambertian)
    const dotProduct = Math.max(
      0,
      intersection.normal[0] * lightDirection[0] +
        intersection.normal[1] * lightDirection[1] +
        intersection.normal[2] * lightDirection[2],
    );

    // Calculate final light contribution
    const lightContrib = intensity * Math.max(0.1, dotProduct); // Small ambient term

    return {
      r: Math.min(255, materialColor.r * lightContrib),
      g: Math.min(255, materialColor.g * lightContrib),
      b: Math.min(255, materialColor.b * lightContrib),
      a: ShadingService.opacity,
    };
  }

  /**
   * Applies ambient lighting to a given background color.
   * This function iterates through all enabled ambient lights and adds their weighted color contribution to the background.
   * @param backgroundColor The initial background color.
   * @param lights An array of all serialized light sources in the scene.
   * @returns The background color with ambient lighting applied, clamped to a valid RGBA range.
   */
  static applyAmbientLighting(backgroundColor: RgbaColor, lights: SerializedLight[]): RgbaColor {
    const result = { ...backgroundColor };

    for (const light of lights) {
      if (light.enabled && light.type === 'ambient') {
        const intensity = light.intensity * 0.5; // Reduced for background
        result.r += (light.color.r * intensity) / 255;
        result.g += (light.color.g * intensity) / 255;
        result.b += (light.color.b * intensity) / 255;
      }
    }

    result.r = Math.min(255, Math.max(0, result.r));
    result.g = Math.min(255, Math.max(0, result.g));
    result.b = Math.min(255, Math.max(0, result.b));

    return result;
  }
}

/**
 * Calculates the light intensity with distance attenuation for a given light source.
 * @param targetPos The 3D position of the point being shaded.
 * @param light The serialized light source data.
 * @param distance The distance from the light source to the target position.
 * @returns The calculated light intensity, clamped between 0 and 1.
 */
function calculateLightIntensity(
  targetPos: Vec3,
  light: SerializedLight,
  distance: number,
): number {
  if (!light.enabled) return 0;

  // Directional lights have infinite range
  if (light.type === 'directional') {
    return light.intensity;
  }

  // Other light types check distance
  if (distance > light.radius) {
    return 0;
  }

  let intensity = light.intensity;

  // Apply distance attenuation
  switch (light.attenuation) {
    case 'none':
      break; // No attenuation

    case 'linear':
      intensity *= Math.max(0, 1 - distance / light.radius);
      break;

    case 'quadratic': {
      const normalizedDistance = distance / light.radius;
      intensity *= Math.max(0, 1 - normalizedDistance * normalizedDistance);
      break;
    }

    case 'realistic': {
      const minDistance = 1;
      const effectiveDistance = Math.max(distance, minDistance);
      const falloff = 1 / (effectiveDistance * effectiveDistance);
      const radiusFalloff = 1 / (light.radius * light.radius);
      intensity *= Math.max(0, falloff - radiusFalloff) / (1 - radiusFalloff);
      break;
    }
  }

  return Math.max(0, intensity);
}

/**
 * Calculates the falloff factor for a spot light based on the angle between the light direction and the spot direction.
 * @param lightDirection The direction vector from the light source to the shaded point.
 * @param light The serialized spot light source data.
 * @returns The spot light falloff factor, ranging from 0 (outside cone) to 1 (full intensity).
 */
function calculateSpotLightFalloff(lightDirection: Vec3, light: SerializedLight): number {
  const spotDir: Vec3 = [...light.direction];

  // Normalize spot direction
  const spotLength = Math.sqrt(spotDir[0] ** 2 + spotDir[1] ** 2 + spotDir[2] ** 2);
  if (spotLength === 0) return 0;

  const normalizedSpotDir: Vec3 = [
    spotDir[0] / spotLength,
    spotDir[1] / spotLength,
    spotDir[2] / spotLength,
  ];

  // Calculate angle between light direction and spot direction
  const dotProduct = Math.max(
    -1,
    Math.min(
      1,
      lightDirection[0] * normalizedSpotDir[0] +
        lightDirection[1] * normalizedSpotDir[1] +
        lightDirection[2] * normalizedSpotDir[2],
    ),
  );

  const angle = (Math.acos(Math.abs(dotProduct)) * 180) / Math.PI;
  const halfAngle = light.spotAngle / 2;
  const penumbraStart = halfAngle - light.spotPenumbra;

  if (angle > halfAngle) {
    return 0; // Outside cone
  } else if (angle < penumbraStart) {
    return 1; // Full intensity
  } else {
    // In penumbra region
    return 1 - (angle - penumbraStart) / light.spotPenumbra;
  }
}
