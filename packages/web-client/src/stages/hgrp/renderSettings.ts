import { createHGRPRenderSettings } from '@hgrp/render/settings';

// The knobs of the HGRP material family this page's renderer draws with: the family reads
// them every frame, the workbench and the looks write them
export const hgrpRenderSettings = createHGRPRenderSettings();
