/**
 * The plan of the house: a coffee shop, the office of the team, a library and a test lab in the middle,
 * and around them one cabin for the leader of each department.
 *
 * All numbers inside a room count from its upper left corner, in pixels of the map. The wall is 96 high.
 * `hang` takes the upper left corner of a thing, `stand` its left edge and the line on which it stands.
 */

/** Walls and floors: group and number on the sheet "Room_Builder", or the ones of the old office. */
export const OFFICE_WALL = 'office';
export const BRICK_WALL = 'brick';
export const GREY_FLOOR = 'grey';
export const PLANK_FLOOR = 'planks';
export const CORRIDOR_FLOOR = [1, 14];

/**
 * The cabins from left to right. The plan is made for a way on the right side of the desk.
 * With `mirrored` everything changes sides.
 */
export const TOP_CABINS = [
  {
    section: 'design', wall: [2, 0], floor: [1, 1],
    hang: [['popart', 81, 25], ['painting2', 183, 33]],
    back: [['easel1', 12, 116]],
    side: [['paint1', 15, 178], ['paint2', 15, 216]],
    desk: ['deskWhite', ['whiteMonitor', 75, -18], ['palette', 6, 12], ['laptop', 42, 2]],
  },
  {
    section: 'product', wall: [2, 6], floor: [3, 15], mirrored: true,
    hang: [['pie', 75, 24], ['cork', 162, 30]],
    back: [['fern', 15, 114]],
    side: [['parcels', 9, 214]],
    desk: ['deskWood', ['laptop', 44, 2], ['paperPile', 76, 6], ['phone', 10, 14]],
  },
  {
    section: 'project-management', wall: [2, 2], floor: [2, 12],
    hang: [['planner', 78, 25], ['diploma', 183, 30]],
    back: [['cabinet', 12, 108], ['cabinet', 45, 108]],
    side: [['papers', 9, 176], ['tray', 9, 222]],
    desk: ['deskWhite', ['laptop', 44, 2], ['paper', 6, 10], ['paperPile', 78, 6]],
  },
  {
    section: 'engineering', wall: [1, 17], floor: [2, 7], mirrored: true,
    hang: [['chart', 84, 24], ['screen', 183, 33]],
    back: [['rack', 9, 108]],
    side: [['bigPlant', 9, 218]],
    desk: ['deskDark', ['monitor', -3, -15], ['monitor', 78, -15], ['laptop', 42, 3], ['phone', 90, 27]],
  },
  {
    section: 'security', wall: [0, 17], floor: [3, 10],
    hang: [['screen', 66, 24], ['screen', 117, 24], ['screenRight', 180, 24]],
    back: [['locker', 9, 108], ['locker', 54, 108]],
    side: [['extinguisher', 15, 170], ['drawers', 9, 222]],
    desk: ['deskDark', ['monitorLeft', -3, -12], ['laptop', 42, 2], ['bigPhone', 81, 9]],
  },
  {
    section: 'spatial-computing', wall: [1, 15], floor: [2, 10], mirrored: true,
    hang: [['brightTv', 81, 27], ['poster1', 186, 33]],
    back: [['blueLamp', 15, 120]],
    side: [['beanbag', 6, 220]],
    desk: ['deskWhite', ['whiteMonitor', -3, -18], ['laptop', 42, 2], ['paper', 84, 9]],
    rug: ['blueRug', 30, 105],
  },
  {
    section: 'game-development', wall: [1, 18], floor: [2, 8],
    hang: [['poster2', 117, 33], ['poster1', 186, 33]],
    back: [['arcade1', 9, 108], ['arcade2', 57, 108]],
    side: [['goldStool', 6, 178], ['parcels2', 9, 218]],
    desk: ['deskPlank', ['monitor', 75, -15], ['laptop', 42, 2], ['tray', -3, -12]],
  },
  {
    section: 'testing', wall: [2, 4], floor: [3, 14], mirrored: true,
    hang: [['notice', 84, 33], ['award', 168, 30]],
    back: [['bottles', 9, 108]],
    side: [['drawers', 9, 170], ['bluePail', 12, 214]],
    desk: ['deskWhite', ['laptop', 44, 2], ['desklamp', 78, -24], ['paper', 6, 10]],
  },
  {
    section: 'gis', wall: [2, 12], floor: [3, 0],
    hang: [['worldMap', 72, 27], ['painting4', 183, 33]],
    back: [['globe', 15, 112]],
    side: [['tree', 6, 214]],
    desk: ['deskWood', ['laptop', 44, 2], ['smallGlobe', 82, -22], ['paper', 6, 10]],
  },
];

export const BOTTOM_CABINS = [
  {
    section: 'marketing', wall: [1, 16], floor: [1, 0],
    hang: [['chart', 75, 24]],
    back: [['flowers2', 15, 112]],
    side: [['tray', 9, 172], ['fern', 9, 222]],
    desk: ['deskWood', ['laptop', 44, 2], ['redPhone', 6, 12], ['paperPile', 78, 4]],
  },
  {
    section: 'paid-media', wall: [1, 14], floor: [1, 13], mirrored: true,
    hang: [['tv', 78, 27], ['smallPopart', 18, 36]],
    back: [],
    side: [['money', 9, 176], ['potPlant', 12, 222]],
    desk: ['deskPlank', ['monitor', -3, -15], ['laptop', 42, 2], ['paperPile', 78, 6]],
  },
  {
    section: 'sales', wall: [0, 9], floor: [0, 11],
    hang: [['trophies', 72, 27]],
    back: [['cactus', 18, 110]],
    side: [['blueCase', 12, 176], ['redCase', 12, 222]],
    desk: ['deskWood', ['laptop', 44, 2], ['bluePhone', 6, 12], ['paper', 84, 8]],
  },
  {
    section: 'support', wall: [2, 15], floor: [2, 15], mirrored: true,
    hang: [['notice', 78, 33]],
    back: [['water', 12, 108]],
    side: [['stool', 6, 172], ['fern', 9, 222]],
    desk: ['deskWhite', ['laptop', 44, 2], ['bluePhone', 4, 12], ['redPhone', 80, 12]],
  },
  {
    section: 'finance', wall: [2, 13], floor: [0, 16],
    hang: [['pie', 75, 24]],
    back: [['locker', 12, 108]],
    side: [['money', 6, 170], [['drawers', ['money', 0, -39]], 9, 222]],
    desk: ['deskWood', ['register', 82, -2], ['laptop', 40, 2], ['paper', 2, 10]],
  },
  {
    section: 'healthcare', wall: [2, 5], floor: [3, 14], mirrored: true,
    hang: [['diploma', 102, 30]],
    back: [['bottles2', 9, 108]],
    side: [['blueStool', 6, 172], ['flowers1', 12, 222]],
    desk: ['deskWhite', ['laptop', 44, 2], ['vase', 92, -20], ['paper', 6, 10]],
  },
  {
    section: 'specialized', wall: [0, 11], floor: [1, 2],
    hang: [['painting3', 126, 33]],
    back: [['fireplace', 9, 110]],
    side: [['potPlant', 9, 220]],
    desk: ['deskPlank', ['tableLamp', 84, -20], ['laptop', 44, 2], ['paperPile', 0, 4]],
    rug: ['redRug', 33, 111],
  },
  {
    section: 'research', wall: [0, 8], floor: [1, 15], mirrored: true,
    hang: [['cork', 96, 36]],
    back: [['redBookcase', 9, 108]],
    side: [['bookPile2', 9, 186], ['openBooks', 9, 224]],
    desk: ['deskWood', ['laptop', 44, 2], ['desklamp', 78, -24], ['paper', 4, 10]],
  },
  {
    section: 'academic', wall: [0, 14], floor: [1, 5],
    hang: [['blackboard', 90, 24]],
    back: [['bookcase', 9, 108]],
    side: [['lectern', 6, 196]],
    desk: ['deskPlank', ['smallGlobe', 82, -22], ['laptop', 40, 2], ['paper', 2, 10]],
  },
];
