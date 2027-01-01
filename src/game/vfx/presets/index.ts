import type { VfxPreset } from '@/contracts/vfx-preset';
import answer from './answer';
import bellcall from './bellcall';
import belltoll from './belltoll';
import bloodburst from './bloodburst';
import boneburst from './boneburst';
import bosstoll from './bosstoll';
import breakage from './breakage';
import chainline from './chainline';
import changeofvow from './changeofvow';
import cindercleave from './cindercleave';
import cindermeteor from './cindermeteor';
import coffinlid from './coffinlid';
import cordpull from './cordpull';
import critburst from './critburst';
import detonate from './detonate';
import emberdeath from './emberdeath';
import evade from './evade';
import frostbomb from './frostbomb';
import frostnova from './frostnova';
import frostshell from './frostshell';
import gallowschains from './gallowschains';
import gravering from './gravering';
import gravespawn from './gravespawn';
import hemorrhage from './hemorrhage';
import herodeath from './herodeath';
import hitspark from './hitspark';
import hollowstar from './hollowstar';
import impactring from './impactring';
import lastnail from './lastnail';
import levelup from './levelup';
import liftoff from './liftoff';
import lightningmark from './lightningmark';
import lootflare from './lootflare';
import naildrive from './naildrive';
import penance from './penance';
import poisonpool from './poisonpool';
import portal from './portal';
import potion from './potion';
import reliquaryward from './reliquaryward';
import requiem from './requiem';
import rimeshards from './rimeshards';
import shatter from './shatter';
import shroudoffrost from './shroudoffrost';
import slamcrack from './slamcrack';
import starlesswinter from './starlesswinter';
import thermal from './thermal';
import umbralburst from './umbralburst';
import umbralveil from './umbralveil';
import volatileorb from './volatileorb';
import wardshell from './wardshell';
import waxsplash from './waxsplash';
import wintersgrasp from './wintersgrasp';

/** Every effect that plays once, grouped for the bench page: hero, hits and deaths, enemy danger, world. */
export const PRESETS: readonly VfxPreset[] = [
  penance, lastnail, cindercleave, gallowschains, reliquaryward, wardshell, liftoff, requiem, changeofvow,
  rimeshards, hollowstar, wintersgrasp, shroudoffrost, frostshell, starlesswinter, umbralveil,
  impactring, hitspark, critburst, frostnova, umbralburst, shatter, thermal, hemorrhage, detonate,
  bloodburst, emberdeath, boneburst, waxsplash,
  slamcrack, chainline, cindermeteor, bosstoll, naildrive, cordpull, coffinlid, frostbomb, volatileorb, lightningmark, poisonpool, gravering, gravespawn,
  levelup, potion, evade, answer, lootflare, breakage, portal, herodeath, belltoll, bellcall,
];
