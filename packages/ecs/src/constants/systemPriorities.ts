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

  FACTORY = 1200, // Step the factory simulations by whole ticks

  // Rendering systems (must be last). Systems sharing a slot run in registration order, so
  // they must not depend on each other's output; a dependency gets its own slot.
  DAMAGE_TEXT = 8000, // Render damage text
  STATE_EFFECT = 8001, // Process state effects
  PLAYER_CONTROL = 8002, // Turn the player's input into a move intent, relative to the camera
  SQUAD_FOLLOW = 8003, // Turn the squad leader's movement into its followers' move intents
  COMBAT_MODE = 8004, // Keep the combat modes and skill keys; tell the graphs what the keys cast
  LOCOMOTION_ANIM = 8005, // Feed the characters' movement to the animation graphs' parameters
  ANIMATION = 8006, // Process animation: sample clips into the local pose
  CHARACTER_MOVEMENT = 8007, // Move characters from their intent and the root motion just played
  FACIAL = 8008, // Layer the face (emotion, face clip, blink) on the sampled pose
  SKELETON_POSE = 8009, // Compose the local pose into world matrices and joint palettes
  SKILL_CAST = 8010, // Report the skill the action just played casts (SkillCastComponent)
  SKILL_SPAWNS = 8011, // Spawn, move and retire the entities the cast skill's timeline brings (they cast skills too)
  CLIP_EFFECTS = 8012, // Spawn what the playing clip brings, before the sockets place it
  SKILL_EFFECTS = 8013, // Spawn and place what the cast skill's timeline brings
  ANIMATION_DRIVEN = 8014, // Decide state from what the clips wrote this frame (parameters): visibility, toggles
  SOCKETS = 8015, // Place carried entities on their host's composed pose
  PARTICLES = 8016, // Simulate particle effects on the frame's final transforms (sockets placed)
  EFFECT_MESH = 8017, // Place and show effect mesh renderers from the frame's simulated effects
  ENTITY_VFX = 8018, // Evaluate entity render VFX on the frame's final transforms
  LIGHT_GROUPS = 8019, // Step light group cross-fades into the member lights' weights
  FOLLOW_CAMERA = 8020, // Place follow cameras on their targets' final transforms
  SKILL_CAMERA = 8021, // Let a followed character's skill camera take over (or blend back to) the follow camera's view
  CLOTH = 8022, // Hand the bone cloth the frame's final pose and transform (simulated on the GPU)
  FACTORY_RENDER = 8023, // Turn the factories' layouts and belt items into instance batches
  RENDER = 9999, // Final rendering
}

/**
 * System invoke time gaps in milliseconds
 */
export const SystemInvokeTimeGaps = {
  AI: 500,
  PICKUP: 50,
};
