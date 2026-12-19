// M_CharV2_Com's regions: a texel belongs to one of five (0..4), and a quantity given per region
// is a table of the material's params.

// A region's value of one quantity: regions 0..3 in `table`, region 4 in `fifth`, none above
fn wuwa_region_value(table: vec4<f32>, fifth: f32, region: u32) -> f32 {
    let low = table[min(region, 3u)];
    return select(select(low, fifth, region == 4u), 0.0, region > 4u);
}

// Whether a region lies in the table's [lo, hi]
fn wuwa_in_regions(region: f32, range: vec2<f32>) -> f32 {
    return select(0.0, 1.0, region + 0.5 >= range.x && range.y >= region - 0.5);
}

// The region of RegionIDTex's texel: the low nibble, the high one where TypeMask.w takes it
fn wuwa_region_of(region_id: f32, type_mask_w: f32) -> u32 {
    let id = u32(region_id * 255.5);
    let secondary = id >> 4u;
    return select(id & 15u, secondary, secondary > 0u && type_mask_w >= 0.5);
}

// The region where UseRegionID is off: fifths of TypeMask.w
fn wuwa_region_of_mask(type_mask_w: f32) -> u32 {
    return u32(floor(min(type_mask_w, 0.99) * 5.0));
}
