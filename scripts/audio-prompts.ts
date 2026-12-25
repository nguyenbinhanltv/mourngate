/**
 * Text prompts and spoken lines for scripts/gen-elevenlabs.ts. All wording is original. `sec` is the requested length:
 * billing is per second, so it is as short as the sound allows. Music stays procedural: its stems share one clock.
 */
export interface SfxPrompt {
  text: string;
  sec: number;
  /** 0..1, how literally the words are taken. Default 0.5. */
  influence?: number;
}

const DRY = 'close microphone, dry, no music, no voices, single isolated game sound effect';
const DARK = 'dark gothic fantasy, short stone crypt reverb, no music, single isolated game sound effect';

export const SFX_PROMPTS: Readonly<Record<string, SfxPrompt>> = {
  'hero.swing1': { text: `Heavy two-handed greatsword cutting air, one medium whoosh with a faint chain rattle, ${DRY}`, sec: 0.6 },
  'hero.swing2': { text: `Heavy greatsword backhand whoosh, slightly higher and faster, faint chain rattle, ${DRY}`, sec: 0.6 },
  'hero.swing3': { text: `Huge overhead greatsword swing, slow deep whoosh that builds and drops, chain wrapped grip rattles, ${DRY}`, sec: 0.8 },
  'hero.evade': { text: `Armoured knight dashes sideways, cloth snap, quick air rush, small belt bells, ${DRY}`, sec: 0.6 },
  'hero.potion': { text: `Cork pulled from a small glass vial, two quick gulps, warm glassy shimmer, ${DRY}`, sec: 1.1 },
  'hero.hurt': { text: `Blow against plate armour with a short pained male exhale inside a closed helmet, ${DRY}`, sec: 0.6 },
  'hero.block': { text: `Weapon glances off a magic ward and steel plate, dull clang with a low hum, ${DRY}`, sec: 0.6 },
  'hero.heartbeat': { text: 'Single slow human heartbeat heard from inside the chest, very low, muffled, isolated', sec: 0.8 },
  'hero.death': { text: `Armoured knight collapses to stone, last breath, a deep bell strikes once and decays, ${DARK}`, sec: 4 },
  'hero.respawn': { text: `Candle flames reignite, reversed bell swell, soft choir breath, spirit returns to the body, ${DARK}`, sec: 2.5 },
  'hero.levelup': { text: `Large bronze bell strike with bright holy overtones and a rising male choir swell, triumphant and solemn, ${DARK}`, sec: 3.5 },
  'step.snow': { text: `One armoured boot step in deep crunchy snow, ${DRY}`, sec: 0.5, influence: 0.7 },
  'step.stone': { text: `One armoured boot step on a stone slab, small buckle tick, ${DRY}`, sec: 0.5, influence: 0.7 },
  'step.wet': { text: `One armoured boot step in shallow water on stone, ${DRY}`, sec: 0.5, influence: 0.7 },

  'skill.cindercleave.cast': { text: `Embers rush into a raised blade, short rising fiery inhale, ${DARK}`, sec: 0.6 },
  'skill.cindercleave.impact': { text: `Massive blade slam releases a wave of fire, deep whoomp, roaring flames, crackle, ${DARK}`, sec: 1.4 },
  'skill.cindercleave.aftermath': { text: `Dying fire on stone, embers crackle and fade, ${DARK}`, sec: 1.8 },
  'skill.gallowschains.cast': { text: `Several rusty iron chains whip through the air, ghostly inhale, ${DARK}`, sec: 0.6 },
  'skill.gallowschains.impact': { text: `Many heavy iron chains burst from stone floor and snap taut, low thud, ${DARK}`, sec: 1.3 },
  'skill.gallowschains.aftermath': { text: `Heavy chains drag and settle on stone, faint whisper, ${DARK}`, sec: 1.8 },
  'skill.reliquaryward.cast': { text: `Soft holy inhale, small glass reliquary hums, ${DARK}`, sec: 0.5 },
  'skill.reliquaryward.impact': { text: `Glowing dome of light snaps into place, bell-like glass resonance with low warm hum, ${DARK}`, sec: 1.6 },
  'skill.reliquaryward.aftermath': { text: `Holy glass shield dissolves in fine shards of light, descending, ${DARK}`, sec: 1.2 },
  'skill.requiem.cast': { text: `Rising male choir and rumbling pressure, air drawn upwards before a holy explosion, ${DARK}`, sec: 1 },
  'skill.requiem.impact': { text: `Colossal holy shockwave, cathedral bell struck by thunder, deep sub impact, ${DARK}`, sec: 3 },
  'skill.requiem.aftermath': { text: `Fading cathedral choir chord with falling embers and bell resonance, ${DARK}`, sec: 4 },
  'skill.changeofvow.cast': { text: `Quick holy flash, blade rings once, cloth turns, ${DARK}`, sec: 0.9 },
  'skill.rimeshards.cast': { text: `Ice shard thrown at high speed, thin glassy whistle, ${DRY}`, sec: 0.5 },
  'skill.rimeshards.impact': { text: `Small ice shard shatters, crisp glassy crack, ${DRY}`, sec: 0.5 },
  'skill.hollowstar.cast': { text: `Frozen orb forms, cold air sucked in, low hum, ${DARK}`, sec: 0.7 },
  'skill.hollowstar.impact': { text: `Large ice orb bursts, deep crack and shower of ice splinters, ${DARK}`, sec: 1.4 },
  'skill.hollowstar.aftermath': { text: `Small ice fragments tinkle on stone, cold air hiss fades, ${DARK}`, sec: 1.6 },
  'skill.wintersgrasp.cast': { text: `Frost creeps quickly over stone, many tiny cracks, ${DARK}`, sec: 0.7 },
  'skill.wintersgrasp.impact': { text: `Giant ice claws burst from the ground and close, heavy crack, ${DARK}`, sec: 1.4 },
  'skill.wintersgrasp.aftermath': { text: `Thick ice creaks and settles, ${DARK}`, sec: 1.8 },
  'skill.shroudoffrost.cast': { text: `Soft icy inhale, ${DARK}`, sec: 0.5 },
  'skill.shroudoffrost.impact': { text: `Frost mist blooms outward, cold airy shimmer, ${DARK}`, sec: 1.5 },
  'skill.starlesswinter.cast': { text: `Dark storm gathers, wind rises, low growl of thunder, ${DARK}`, sec: 1 },
  'skill.starlesswinter.impact': { text: `Violent black snowstorm, howling wind with ice shards and distant ghostly voices, constant intensity, ${DARK}`, sec: 6.5 },
  'skill.starlesswinter.aftermath': { text: `Snowstorm collapses into silence, last gust, ice dust falls, ${DARK}`, sec: 2.5 },
  'skill.umbralveil.cast': { text: `Quick shadow swirl, whispering breath, muffled low pulse, ${DARK}`, sec: 0.9 },

  'impact.flesh': { text: `Blade hits a dry undead body, meaty thud with small bone crunch, ${DRY}`, sec: 0.5 },
  'impact.bone': { text: `Heavy weapon breaks old bones, dry hollow crack, ${DRY}`, sec: 0.5 },
  'impact.metal': { text: `Greatsword strikes rotten chain mail and iron, dull clang, ${DRY}`, sec: 0.6 },
  'impact.stone': { text: `Weapon chips a stone block, short crack with grit, ${DRY}`, sec: 0.5 },
  'impact.wax': { text: `Ball of burning wax splashes on stone, wet splat and short flame hiss, ${DRY}`, sec: 0.6 },
  'impact.crit': { text: `Sharp critical blow, bright steel ring over a deep punch, ${DRY}`, sec: 0.6 },
  'impact.heavy': { text: `Very heavy low body impact, sub bass punch, no ring, ${DRY}`, sec: 0.6 },
  'impact.holy': { text: `Short burst of holy light, warm glass chime over a soft thud, ${DRY}`, sec: 0.6 },
  'impact.fire': { text: `Short fire burst, whoof and crackle, ${DRY}`, sec: 0.6 },
  'impact.frost': { text: `Short frost hit, crisp ice crack, ${DRY}`, sec: 0.5 },
  'impact.shadow': { text: `Short dark magic hit, muffled implosion with a whisper, ${DRY}`, sec: 0.6 },

  'enemy.husk.windup': { text: `Starved undead creature draws a sharp raspy breath before striking, ${DRY}`, sec: 0.6 },
  'enemy.husk.attack': { text: `Rusty sickle slash with a short feral snarl, ${DRY}`, sec: 0.5 },
  'enemy.husk.voice': { text: `Low hungry rattle of a starved undead creature, ${DRY}`, sec: 1.2 },
  'enemy.husk.death': { text: `Starved undead creature dies, choked rasp, body falls, ${DRY}`, sec: 0.9 },
  'enemy.votary.windup': { text: `Robed cultist whispers a short prayer while wax bubbles and a flame grows, ${DRY}`, sec: 0.8 },
  'enemy.votary.attack': { text: `Ball of fire thrown, short flaming whoosh, ${DRY}`, sec: 0.6 },
  'enemy.votary.voice': { text: `Hooded cultist mutters under the breath, wordless, ${DRY}`, sec: 1.4 },
  'enemy.votary.death': { text: `Robed cultist collapses with a long whispering exhale, candles fall and go out, ${DRY}`, sec: 1.1 },
  'enemy.hauler.windup': { text: `Huge brute grunts and lifts an iron weight, ${DRY}`, sec: 1 },
  'enemy.hauler.attack': { text: `Giant iron bell clapper slams a stone floor, deep boom, debris, ${DRY}`, sec: 1.2 },
  'enemy.hauler.sweep': { text: `Huge iron weight swings past, slow deep whoosh with a grunt, ${DRY}`, sec: 0.9 },
  'enemy.hauler.voice': { text: `Very low bestial breathing of a giant, bones rattle on its back, ${DRY}`, sec: 1.6 },
  'enemy.hauler.death': { text: `Giant brute dies with a deep groan, a load of skulls and bones crashes to the floor, ${DRY}`, sec: 1.9 },
  'enemy.oathbound.windup': { text: `Undead soldier growls inside an iron helmet, armour shifts, ${DRY}`, sec: 0.7 },
  'enemy.oathbound.attack': { text: `Spear thrust, fast air hiss with metal rattle, ${DRY}`, sec: 0.5 },
  'enemy.oathbound.voice': { text: `Hollow metallic murmur of a dead soldier in a closed helmet, ${DRY}`, sec: 1.3 },
  'enemy.oathbound.death': { text: `Armoured skeleton falls apart, mail and shield clatter on stone, ${DRY}`, sec: 1.2 },
  'enemy.emerge': { text: `Creature claws its way out of frozen ground, stones and dirt, ${DRY}`, sec: 1.1 },
  'enemy.elite': { text: `Ominous low horn made of bone with a chained bell, warning of a stronger foe, ${DARK}`, sec: 2 },
  'telegraph.warn': { text: `Short rising ember hiss with a low warning pulse, ${DRY}`, sec: 0.7 },
  'telegraph.boss': { text: `Deep warning pulse, stone cracks spread and glow, tension rises, ${DARK}`, sec: 1.1 },
  'hazard.explosion': { text: `Fire bomb explodes on stone, deep boom, debris, ${DARK}`, sec: 1.4 },
  'hazard.frost': { text: `Frost bomb bursts, air freezes with a hard crack, ${DARK}`, sec: 1.3 },
  'hazard.fire': { text: `Patch of ground bursts into flame and keeps burning, ${DARK}`, sec: 1.8 },
  'hazard.poison': { text: `Thick poison bubbles up from the ground, hissing gas, ${DARK}`, sec: 1.6 },
  'hazard.lightning': { text: `Lightning strikes a stone floor very close, sharp crack and short rumble, ${DARK}`, sec: 1.4 },
  'hazard.wall': { text: `Wall of bone and stone rises quickly from the ground, grinding, ${DARK}`, sec: 1 },
  'reaction.shatter': { text: `Frozen body shatters into many ice pieces, ${DRY}`, sec: 1 },
  'reaction.thermal': { text: `Fire meets ice, violent steam burst, ${DRY}`, sec: 1.1 },
  'reaction.hemorrhage': { text: `Wet burst of blood, heavy splash, ${DRY}`, sec: 0.8 },
  'reaction.detonate': { text: `Compact fiery detonation, punchy, ${DRY}`, sec: 1.1 },

  'boss.intro': { text: `Colossal drowned creature rises from black water, chains, one cracked bronze bell tolls, deep roar, ${DARK}`, sec: 6 },
  'boss.windup': { text: `Colossal creature inhales through water, bronze and chains groan, ${DARK}`, sec: 1.3 },
  'boss.sweep': { text: `Enormous arm sweeps past with rushing air and dragging chain, ${DARK}`, sec: 1.4 },
  'boss.slam': { text: `Gigantic bronze bell slams into a stone floor, crushing sub impact, cracked bell ring, rubble, ${DARK}`, sec: 2.6 },
  'boss.toll': { text: `Huge cracked bronze bell tolls once, shockwave of sound, ${DARK}`, sec: 4 },
  'boss.chains': { text: `Three huge chains lash out along the stone floor and strike, ${DARK}`, sec: 1.6 },
  'boss.charge': { text: `Colossal creature charges through shallow water, heavy stomps, ${DARK}`, sec: 1.8 },
  'boss.roar': { text: `Drowned giant roars as a broken choir, many voices, gurgling, ${DARK}`, sec: 2.4 },
  'boss.cinder': { text: `Burning cinder falls and bursts on wet stone, hiss, ${DARK}`, sec: 0.9 },
  'boss.phase': { text: `Bronze bell splits open with a scream of metal, fire erupts, drowned choir shouts, ${DARK}`, sec: 4 },
  'boss.stagger': { text: `Giant loses balance, bronze groans, heavy knee hits stone, bell rings out of tune, ${DARK}`, sec: 2.6 },
  'boss.death': { text: `Drowned giant collapses, bell shatters, long choir exhale sinks into deep water, ${DARK}`, sec: 7 },

  'wright.windup': { text: `Very old blind craftsman breathes in sharply through the nose while wood and rope creak, dry, ${DRY}`, sec: 0.8 },
  'wright.nail': { text: `Huge iron coffin nail falls and is driven into a stone floor in one blow, iron ring, grit, ${DARK}`, sec: 0.9 },
  'wright.deep': { text: `Iron nail head struck again and sinks deeper, dull iron on iron, short, ${DARK}`, sec: 0.7 },
  'wright.reel': { text: `Wooden windlass turns faster and faster, ratchet clicks, wet rope creaks and tightens, rising tension, no hit at the end, ${DARK}`, sec: 1 },
  'wright.pull': { text: `Several long waxed ropes snap taut at once, whip crack, deep string twang, ${DARK}`, sec: 1.2 },
  'wright.bound': { text: `Ropes tighten round an old giant, choked dry gasp, wood splits, one knee hits stone, ${DARK}`, sec: 1.8 },
  'wright.lid': { text: `Heavy coffin lid of oak planks falls flat on a stone floor, hollow boom, dust, no ring, ${DARK}`, sec: 1.6 },
  'wright.wax': { text: `Hot sealing wax poured on stone, hiss, a dozen candle flames catch at once, ${DARK}`, sec: 1.4 },
  'wright.run': { text: `Giant on wooden soles runs four fast steps along a humming rope, a nail is torn out of stone, ${DARK}`, sec: 0.95 },

  'loot.drop.common': { text: `Small leather and iron item lands on stone, dull, ${DRY}`, sec: 0.5 },
  'loot.drop.magic': { text: `Small item lands with a soft two-note glass chime, ${DRY}`, sec: 0.9 },
  'loot.drop.rare': { text: `Item lands with a clear three-note golden chime, ${DRY}`, sec: 1.3 },
  'loot.drop.legendary': { text: `Legendary treasure revealed, deep bell hit, beam of light hums, choir swell, ${DARK}`, sec: 3 },
  'loot.drop.unique': { text: `Ancient relic revealed, reversed swell into a dark bell, wide choir and shimmering overtones, ${DARK}`, sec: 4 },
  'loot.pickup': { text: `Leather pouch and metal item picked up quickly, ${DRY}`, sec: 0.5 },
  'loot.gold.drop': { text: `A few gold coins fall on stone, ${DRY}`, sec: 0.7 },
  'loot.gold': { text: `Small handful of gold coins collected, ${DRY}`, sec: 0.5 },
  'loot.globe': { text: `Warm liquid orb absorbed, soft heartbeat and glass shimmer, ${DRY}`, sec: 0.8 },
  'loot.material': { text: `Small pile of ash and bone chips scooped into a pouch, ${DRY}`, sec: 0.5 },
  'break.urn': { text: `Clay burial urn shatters, ash and shards, ${DRY}`, sec: 0.8 },
  'break.crate': { text: `Old wooden crate smashed to pieces, ${DRY}`, sec: 0.8 },
  'break.barrel': { text: `Old wooden barrel smashed, iron hoops ring, ${DRY}`, sec: 0.9 },
  'gate.open': { text: `Heavy iron gate grinds upward on chains and locks, ${DARK}`, sec: 2.6 },
  'gate.close': { text: `Heavy iron gate falls and slams shut, ${DARK}`, sec: 1.6 },

  'bell.wake': { text: `One deep strike on a tall bronze bell in a timber frame, wood creaks under the weight, long warm tail, ${DARK}`, sec: 2.2 },
  'bell.toll': { text: `Short clear strike on a bronze bell, damped quickly, ${DRY}`, sec: 0.7 },
  'bell.last': { text: `Single muffled tap on a bell with a hand resting on it, ${DRY}`, sec: 0.5 },
  'bell.end': { text: `Ringing bronze bell is caught and silenced by a gloved hand, short scrape, ${DRY}`, sec: 0.9 },

  'ui.open': { text: `Old leather book opens, parchment, ${DRY}`, sec: 0.5 },
  'ui.close': { text: `Old leather book closes softly, ${DRY}`, sec: 0.5 },
  'ui.click': { text: `Tiny iron latch click, ${DRY}`, sec: 0.5, influence: 0.8 },
  'ui.hover': { text: `Very soft parchment tick, ${DRY}`, sec: 0.5, influence: 0.8 },
  'ui.move': { text: `Small item placed on wood, ${DRY}`, sec: 0.5 },
  'ui.equip': { text: `Armour strap buckled and plate settles, ${DRY}`, sec: 0.6 },
  'ui.unequip': { text: `Armour strap released, ${DRY}`, sec: 0.5 },
  'ui.error': { text: `Muted low cracked bell knock, refusal, ${DRY}`, sec: 0.5 },
  'ui.denied': { text: `Dry muffled knock, empty, ${DRY}`, sec: 0.5 },
  'ui.ready': { text: `Tiny soft bell ping, ${DRY}`, sec: 0.5 },
  'ui.skill': { text: `Wax seal pressed, warm bell tone, ${DRY}`, sec: 1.1 },
  'ui.salvage': { text: `Metal item crushed on an anvil into ash, ${DRY}`, sec: 0.8 },
  'ui.upgrade': { text: `Three hammer blows on an anvil, last one rings bright, ${DRY}`, sec: 1.6 },
  'ui.reroll': { text: `Small bones tossed in a bowl with a magic shimmer, ${DRY}`, sec: 1 },
  'ui.objective': { text: `Solemn bell chime of a completed task, ${DARK}`, sec: 2 },
  'ui.zone': { text: `Low solemn choir swell and one distant bell as a new place is revealed, ${DARK}`, sec: 4 },
  'ui.shrine': { text: `Blessing from an old shrine, warm choir and glowing glass, ${DARK}`, sec: 2.5 },

  'ambience.snow': { text: 'Seamless loop of cold wind over a ruined snowy courtyard at night, soft hiss of snow, no music, no voices', sec: 28 },
  'ambience.crypt': { text: 'Seamless loop of a huge quiet stone crypt, low air tone, faint candle flutter, far water drips, no music, no voices', sec: 26 },
  'ambience.boss': { text: 'Seamless loop of a flooded stone hall, slow dark water, deep underwater rumble, chains sway far away, no music, no voices', sec: 27 },
  'ambience.bell': { text: `One very distant church bell carried by wind, ${DARK}`, sec: 6 },
  'ambience.gust': { text: 'One strong gust of cold wind with powder snow passes, isolated', sec: 4 },
  'ambience.drip': { text: 'One water drop falls in a large stone crypt, long echo, isolated', sec: 1.5 },
  'ambience.groan': { text: 'Far away stone and iron groan deep under a cathedral, long reverb, isolated', sec: 4 },
};

export interface VoiceLine {
  text: string;
  voice: keyof typeof VOICES;
}
/**
 * Voices are picked by name from the account's voice library at run time; a voice id in the environment variable wins.
 * settings are the voice_settings fields of the text-to-speech endpoint.
 */
export const VOICES = {
  cantor: { env: 'ELEVENLABS_VOICE_CANTOR', search: 'deep', settings: { stability: 0.35, similarity_boost: 0.7, style: 0.45, speed: 0.82 } },
  smith: { env: 'ELEVENLABS_VOICE_SMITH', search: 'gravelly', settings: { stability: 0.5, similarity_boost: 0.75, style: 0.2, speed: 0.95 } },
  keeper: { env: 'ELEVENLABS_VOICE_KEEPER', search: 'old', settings: { stability: 0.55, similarity_boost: 0.75, style: 0.15, speed: 0.9 } },
  pilgrim: { env: 'ELEVENLABS_VOICE_PILGRIM', search: 'whisper', settings: { stability: 0.4, similarity_boost: 0.75, style: 0.3, speed: 0.95 } },
} as const;

export const VOICE_LINES: Readonly<Record<string, VoiceLine>> = {
  'voice.cantor.intro': { voice: 'cantor', text: 'Who wades into my choir? Kneel, little flame. The water has kept your place.' },
  'voice.cantor.phase2': { voice: 'cantor', text: 'You crack the bell, and still it tolls. Sing, my drowned. Sing!' },
  'voice.cantor.phase3': { voice: 'cantor', text: 'Then hear the last verse. No breath. No dawn. Only the deep.' },
  'voice.cantor.death': { voice: 'cantor', text: 'The hymn is over. It is so quiet.' },
  'voice.cantor.triumph': { voice: 'cantor', text: 'Another voice for the lower rows.' },
  'voice.smith.greet': { voice: 'smith', text: 'Iron remembers what the hand forgets. Show me what broke.' },
  'voice.keeper.greet': { voice: 'keeper', text: 'Leave it with me. The dead do not steal from their own.' },
  'voice.pilgrim.warning': { voice: 'pilgrim', text: 'When the bell under the water rings, do not count the strokes.' },
};

/** Published prices, USD, read on 2026-12-25 at https://elevenlabs.io/pricing/api. Only used for the --dry-run estimate. */
export const PRICE = { sfxPerMinute: 0.12, ttsPer1kChars: 0.08 } as const;
