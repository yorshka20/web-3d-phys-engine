export enum SystemPriorities {
  // Spatial systems (must be first)
  SPATIAL_GRID = 0,

  // Core game systems
  LIFECYCLE = 100, // Handle entity lifecycle
  PERFORMANCE = 101, // Handle performance
  INPUT = 200, // Input systems (early processing)
  RECYCLE = 102, // Recycle entities

  // Core game systems
  SPAWN = 300, // Spawn new entities
  AI = 400, // AI decision making
  WEAPON = 500, // Weapon firing
  CHASE = 600, // Chase target

  FORCE_FIELD = 601, // Force field
  PHYSICS = 700, // Apply movement

  TRANSFORM = 800, // Update transform
  BORDER = 801, // Handle movement border

  COLLISION = 900, // Collision detection
  DAMAGE = 901, // Process damage
  DEATH = 1000, // Process death

  PICKUP = 1100, // Handle pickups

  // Rendering systems (must be last)
  DAMAGE_TEXT = 8000, // Render damage text
  STATE_EFFECT = 8001, // Process state effects
  ANIMATION = 8002, // Process animation: sample clips into the local pose
  FACIAL = 8003, // Layer the face (emotion, face clip, blink) on the sampled pose
  SKELETON_POSE = 8004, // Compose the local pose into world matrices and joint palettes
  CLIP_EFFECTS = 8005, // Spawn what the playing clip brings, before the sockets place it
  ANIMATION_DRIVEN = 8006, // React to what the clips wrote this frame (animator parameters)
  PARTICLES = 8007, // Simulate particle effects on the frame's final transforms (sockets placed)
  ENTITY_VFX = 8008, // Evaluate entity render VFX on the frame's final transforms
  RENDER = 9999, // Final rendering
}

/**
 * System invoke time gaps in milliseconds
 */
export const SystemInvokeTimeGaps = {
  AI: 500,
  PICKUP: 50,
};
