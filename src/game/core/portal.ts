/**
 * Where this copy of the game stands. `vite build --mode itch` or `--mode crazygames` (scripts/portal.mjs) makes one for a
 * page that belongs to somebody else; every other build is for a site of our own. What differs there is said here and
 * nowhere else. docs/portals.md has the rules of the portals behind it.
 */
const MODE: string | undefined = import.meta.env?.MODE;
const PORTAL = MODE === 'itch' || MODE === 'crazygames';

/** What a friend can open to play this, without what stands behind it. Null in the frame of a portal: its address leads nowhere without the page around it. */
export const page = (): string | null => (PORTAL ? null : location.origin + location.pathname);
/** The texts of the licences. Servers we do not know show a .txt and offer a .md as a download. */
export const LICENCES = `${import.meta.env?.BASE_URL ?? '/'}licenses.${PORTAL ? 'txt' : 'md'}`;
/** False on a portal: our small server takes words and counts from our own page only, and a portal wants nothing sent anywhere. */
export const OWN_SERVER = !PORTAL;
/** True where the portal asks for a game for twelve-year-olds: no blood until the player wants it. */
export const MILD = MODE === 'crazygames';
/** False where the portal has a button for the full screen and wants no second one. */
export const OWN_FULL_SCREEN = MODE !== 'crazygames';
