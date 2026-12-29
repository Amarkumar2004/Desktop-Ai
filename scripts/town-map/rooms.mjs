/** Builds and furnishes all rooms. The numbers of a room count from its upper left corner, the wall is 96 high. */
import { TILE, WALL_HEIGHT, X, Y } from './house.mjs';
import {
  BOTTOM_CABINS, BRICK_WALL, CORRIDOR_FLOOR, GREY_FLOOR, OFFICE_WALL, PLANK_FLOOR, TOP_CABINS,
} from './plan.mjs';

/** Rows of tiles from the top: cabins, corridor, large rooms, corridor, cabins. */
const TOP = Y(0);
const MIDDLE = Y(7);
const BOTTOM = Y(17);
const END = Y(22);
const CABIN = 5 * TILE;
const MIDDLE_HEIGHT = 8 * TILE;

/** A person at a desk: from the middle of the picture to the edge of the desk. */
const DESK_BELOW = 27;
/** From the line on which a chair stands up to the middle of the person in it. */
const SITTING = 52;

/** Places around somebody who works, for those who bring something: [x, y, facing] from the point given. */
const around = ({ x, y }, points) => points.map(([left, top, facing]) => ({ x: x + left, y: y + top, facing }));

export function furnish(house) {
  // One floor for all ways. The rooms are laid over it.
  house.floor(CORRIDOR_FLOOR, X(0), TOP, 45 * TILE, 22 * TILE, { below: false, beside: false });
  house.block(0, 0, house.ground.width, TOP + WALL_HEIGHT + 8);
  house.block(0, END - 8, house.ground.width, TILE);
  house.block(0, 0, X(0) + 8, house.ground.height);
  house.block(X(45) - 8, 0, TILE, house.ground.height);

  TOP_CABINS.forEach((plan, i) => cabin(house, plan, X(i * 5), TOP, true));
  BOTTOM_CABINS.forEach((plan, i) => cabin(house, plan, X(i * 5), BOTTOM, false));
  cafe(house, room(house, 'cafe', 0, 10, [2, 12], [1, 5]));
  office(house, room(house, 'office', 12, 15, OFFICE_WALL, GREY_FLOOR));
  library(house, room(house, 'library', 29, 8, [0, 14], [1, 5]));
  lab(house, room(house, 'lab', 37, 8, BRICK_WALL, PLANK_FLOOR));
  corridors(house);
  outerWalls(house);
  house.seats.sort((a, b) => a.seatId.localeCompare(b.seatId));
  house.finish();
}

// ── Cabins ──────────────────────────────────────────────

function cabin(house, plan, x, y, onTop) {
  const { section, wall, floor, hang, back, side, desk, rug, mirrored } = plan;
  const flip = (left, width) => x + (mirrored ? CABIN - left - width : left);
  const wide = (name) => house.picture(name).width;
  const block = (left, top, width, height) => house.block(flip(left, width), y + top, width, height);

  house.floor(floor, x, y + WALL_HEIGHT, CABIN, CABIN - WALL_HEIGHT);
  house.wall(wall, x, y, CABIN);
  if (rug) house.lay(rug[0], flip(rug[1], wide(rug[0])), y + rug[2]);
  for (const [name, left, top] of hang) {
    // Below, the door takes the place on the right side of the wall.
    if (onTop || left < 170) house.lay(name, flip(left, wide(name)), y + top);
  }
  for (const [name, left, bottom] of back) house.stand(name, flip(left, wide(name)), y + bottom);
  for (const [name, left, bottom] of side) house.stand(name, flip(left, wide(name)), y + bottom);
  block(8, 104, 48, 128);

  const seat = { x: flip(60, 123) + 61, y: y + 117 };
  house.stand('seatBack', seat.x - 24, seat.y + 42, 4);
  const [table, ...things] = desk;
  house.stand([table, ...things], flip(60, 123), seat.y + DESK_BELOW + 69);
  block(56, 168, 128, 32);

  if (onTop) {
    house.barAcross(y + CABIN, flip(0, 135), flip(0, 135) + 135);
    block(0, 232, 136, 8);
  } else {
    house.door(CORRIDOR_FLOOR, flip(180, TILE), y);
    block(0, 8, 184, WALL_HEIGHT);
  }
  house.barDown(x, y + 9, y + CABIN);
  house.block(x - 8, y, 16, CABIN);

  const way = flip(200, 16) + 8;
  house.cabins.push({
    section,
    x, y, width: CABIN, height: CABIN,
    sign: { x: onTop ? x + CABIN / 2 : flip(9, 171) + 85, y: y + 4 },
    seat,
    // Beside the desk, and in front of it.
    guests: [
      { x: way, y: y + 152, facing: mirrored ? 'right' : 'left' },
      { x: seat.x + (mirrored ? -34 : 34), y: y + 216, facing: 'up' },
    ],
  });
}

// ── The large rooms in the middle ───────────────────────

function room(house, id, column, tiles, wall, floor) {
  const [x, y, width] = [X(column), MIDDLE, tiles * TILE];
  house.floor(floor, x, y + WALL_HEIGHT, width, MIDDLE_HEIGHT - WALL_HEIGHT);
  house.wall(wall, x, y, width);
  return {
    x, y, width,
    lay: (name, left, top) => house.lay(name, x + left, y + top),
    stand: (name, left, bottom, depth) => house.stand(name, x + left, y + bottom, depth),
    block: (left, top, wide, high) => house.block(x + left, y + top, wide, high),
    /** A place to stand and do something. x and y are between the feet. */
    place: (left, top, facing, move) => {
      house.places.push({ room: id, x: x + left, y: y + top, facing, ...(move && { move }) });
    },
    /** A chair with somebody in it who looks to one side. */
    chair: (name, left, bottom, facing) => {
      house.stand(name, x + left, y + bottom, 10);
      const middle = left + Math.round(house.picture(name).width / 2) + (facing === 'right' ? -1 : 1);
      house.places.push({ room: id, x: x + middle, y: y + bottom - SITTING, facing, move: 'sit', seated: true });
    },
  };
}

/** A black board with a price list in chalk. */
function menu(house, seed) {
  const name = `menu${seed}`;
  const board = house.compose(['menu']);
  [[255, 255, 255], [246, 214, 120], [255, 255, 255], [190, 230, 200]].forEach((chalk, line) => {
    const width = 18 + ((seed * 7 + line * 5) % 4) * 3;
    board.fill(9, 15 + line * 6, width, 3, chalk);
    board.fill(45, 15 + line * 6, 9, 3, chalk);
  });
  house.cuts.set(name, board);
  return name;
}

function cafe(house, { lay, stand, block, place, chair }) {
  stand('fridge', 12, 108);
  stand('breadRack', 93, 108);
  for (const [left, seed] of [[186, 1], [262, 2], [338, 3]]) lay(menu(house, seed), left, 22);
  lay('openSign', 417, 32);
  stand(['counter', ['pastry1', 6, 9], ['pastry2', 50, 3], ['pastry4', 93, 9]], 171, 153);
  stand(['counter', ['register', 8, -12], ['coffeeMachine', 58, -28], ['coffeeCups', 90, -10]], 309, 153);
  block(168, 104, 280, 48);
  place(222, 172, 'up', 'write');
  place(328, 172, 'up', 'write');
  place(392, 172, 'up', 'write');
  place(52, 126, 'up', 'write');

  // Two rows of tables. There is a way between them and one along the counter.
  const cups = ['coffeeCups', 14, -8];
  for (const [left, bottom, things] of [
    [230, 258, [['pastry3', 12, 2]]], [368, 258, [cups]], [230, 354, [cups]], [368, 354, [['pastry1', 10, 6]]],
  ]) {
    chair('woodToRight', left - 35, bottom - 3, 'right');
    chair('woodToLeft', left + 58, bottom - 3, 'left');
    stand(['squareTable', ...things], left, bottom);
  }
  block(200, 232, 272, 16);
  block(200, 328, 272, 16);

  lay('sandRug', 15, 246);
  stand('floorLamp', 63, 236);
  chair('yellowRight', 12, 324, 'right');
  chair('yellowLeft', 108, 324, 'left');
  stand(['smallTable', ['vase2', 8, -30]], 66, 318);
  stand('fern', 12, 381);
  block(8, 296, 160, 32);
  block(56, 216, 56, 16);
  block(8, 360, 56, 24);

  // The terrace along the corridor, and the way in from the side.
  for (const left of [216, 300, 384]) stand(left === 300 ? 'violetRow' : 'flowerRow', left, 387);
  block(216, 376, 256, 8);
  house.barDown(X(10), MIDDLE + 9, MIDDLE + 250);
  house.barDown(X(10), MIDDLE + 350, MIDDLE + MIDDLE_HEIGHT);
  block(472, 0, 16, 248);
  block(472, 344, 16, 48);
  block(0, 8, 480, WALL_HEIGHT);
}

/** The desks of the old office, as they have always been. */
function cubicles(house) {
  const partition = [0, 1, 2].map((row) => [0, 1, 2, 3, 4, 5, 6, 4, 5, 6].map((column) => [column, 26 + row]));
  const three = (from, row) => [from, from + 1, from + 2].map((column) => [column, row]);
  const lines = (upper, lower, last) => [
    [null, ...upper], [null, ...lower], [null, ...last],
  ];
  const desk = [28, 30, 31].map((row) => [...three(7, row), ...three(7, row), ...three(7, row)]);
  const all = house.tiles('office', partition);
  const layers = [
    lines(...desk),
    lines([], [...three(7, 26), [10, 26], null, [12, 26], ...three(10, 30)], [...three(7, 27), ...three(10, 27), ...three(10, 31)]),
    lines([...three(13, 32), null, [11, 7], null, ...three(13, 31)], [], []),
  ];
  for (const layer of layers) {
    const picture = house.tiles('office', layer);
    all.draw(picture, [0, 0, picture.width, picture.height], 0, 0);
  }
  house.pictures.set('cubicles', all);
}

function office(house, { x, y, lay, stand, block, place }) {
  lay('cooling', 15, 21);
  lay('board', 108, 24);
  lay('medal', 207, 30);
  stand('shelf', 258, 108);
  lay('chart', 360, 24);
  stand('fern', 459, 108);
  lay('smallPopart', 516, 27);
  stand('smallCabinet', 516, 108);
  stand('water', 561, 108);
  stand('snacks', 612, 108);
  stand('potPlant', 669, 108);
  // Under the shelf: EURO at the chart, others at the empty board, the water and the snacks.
  place(152, 124, 'up', 'write');
  place(582, 124, 'up');
  place(646, 124, 'up', 'write');

  cubicles(house);
  const [left, top] = [12, 174];
  house.things.push(['cubicles', x + left, y + top, y + top + 142]);
  block(56, 200, 432, 112);
  const desk = (seatId, seatX, facing) => {
    const seat = { seatId, x: x + seatX, y: y + (facing === 'down' ? top : top + 123), facing };
    const back = facing === 'down';
    if (back) stand('seatBack', seatX - 24, top + 42, 2);
    else stand('seatFront', seatX - 24, top + 123 + 62, 10);
    seat.guests = around(seat, back
      ? [[46, 10, 'left'], [-46, 10, 'right'], [34, -34, 'down']]
      : [[46, 34, 'left'], [-46, 34, 'right'], [0, 78, 'up']]);
    house.seats.push(seat);
  };
  desk('seat-0', 132, 'down');
  desk('seat-1', 420, 'down');
  desk('seat-2', 276, 'up');
  desk('seat-3', 276, 'down');
  desk('seat-4', 132, 'up');
  desk('seat-5', 420, 'up');

  // The desk of the boss, in the corner on the right.
  const [cornerX, cornerY] = [552, 206];
  lay('blueRug', 531, 222);
  house.pictures.set('bossDeskSide', (() => {
    const desk = house.tiles('office', [[[2, 49], [3, 49]], [[1, 50], [2, 50]]]);
    const things = house.tiles('office', [[[10, 44]], [[10, 45]]]);
    desk.draw(things, [0, 0, things.width, things.height], 0, 0);
    return desk;
  })());
  house.pictures.set('bossDesk', (() => {
    const desk = house.tiles('office', [[[1, 51], [2, 51]]]);
    const things = house.tiles('office', [[[10, 46]]]);
    desk.draw(things, [0, 0, things.width, things.height], 0, 0);
    const phone = house.tiles('office', [[[10, 9]]]);
    desk.draw(phone, [0, 0, TILE, TILE], 44, -24);
    return desk;
  })());
  house.things.push(['bossDeskSide', x + cornerX, y + cornerY, y + cornerY + 60]);
  house.things.push(['bossDesk', x + cornerX, y + cornerY + 96, y + cornerY + 142]);
  stand('orangeLeft', cornerX + 48, cornerY + 90, 14);
  house.boss = { x: x + cornerX + 60, y: y + cornerY + 34, facing: 'left' };
  house.block(x + cornerX, y + cornerY, 94, 42);
  house.block(x + cornerX, y + cornerY + 42, 47, 47);
  house.block(x + cornerX - 2, y + cornerY + 90, 97, 53);
  stand('cactus', 672, 372);
  block(664, 344, 56, 32);

  // Open to the ways on both sides and to the corridor below.
  for (const side of [X(12), X(27)]) {
    house.barDown(side, MIDDLE + 9, MIDDLE + WALL_HEIGHT);
    house.barDown(side, MIDDLE + 210, MIDDLE + MIDDLE_HEIGHT);
    house.block(side - 8, MIDDLE, 16, WALL_HEIGHT + 8);
    house.block(side - 8, MIDDLE + 200, 16, MIDDLE_HEIGHT - 200 + 8);
  }
  block(0, 8, 720, WALL_HEIGHT);
  const board = { x: x + 405, y: y + 126 };
  house.work.whiteboard = {
    ...board, facing: 'up', move: 'write',
    guests: around(board, [[60, 14, 'left'], [-60, 14, 'right'], [106, 22, 'left']]),
  };
}

/** The wall towards the lower corridor, with an opening in the middle. */
function front(house, { x, y, width }) {
  house.barAcross(y + MIDDLE_HEIGHT, x, x + 135);
  house.barAcross(y + MIDDLE_HEIGHT, x + 249, x + width);
  house.block(x, y + 376, 136, 8);
  house.block(x + 248, y + 376, width - 248, 8);
}

function library(house, self) {
  const { x, y, lay, stand, block, place, chair } = self;
  house.door(CORRIDOR_FLOOR, x + 15, y);
  block(56, 8, 328, WALL_HEIGHT);
  stand('books1', 78, 108);
  stand('books2', 174, 108);
  stand('books4', 270, 108);
  place(126, 124, 'up', 'write');
  place(330, 124, 'up', 'write');

  chair('toRight', 24, 252, 'right');
  chair('toLeft', 126, 252, 'left');
  stand(['tableOrange', ['openBooks', 14, 0]], 54, 255);
  block(24, 232, 144, 16);
  stand('tallBooks', 222, 246);
  block(216, 216, 160, 24);
  place(294, 262, 'down', 'read');

  lay('greenRug', 18, 282);
  chair('chairRight', 12, 354, 'right');
  stand('blueLamp', 72, 330);
  stand('bookPile2', 87, 372);
  block(8, 312, 144, 56);
  stand('globe', 336, 304);
  stand('bookPile1', 264, 366);
  stand('fern', 330, 366);
  block(264, 328, 120, 40);
  block(328, 280, 56, 24);

  front(house, self);
  house.barDown(x, y + 9, y + MIDDLE_HEIGHT);
  house.block(x - 8, y, 16, MIDDLE_HEIGHT);
  // SPY reads in front of the shelves.
  const shelf = { x: x + 216, y: y + 134 };
  house.work.bookshelf = {
    ...shelf, facing: 'down', move: 'read',
    guests: around(shelf, [[-58, 8, 'right'], [58, -2, 'left'], [-70, 44, 'right']]),
  };
}

function lab(house, self) {
  const { x, y, lay, stand, block, place } = self;
  house.door(CORRIDOR_FLOOR, x + 321, y);
  block(0, 8, 328, WALL_HEIGHT);
  stand('toolRack', 15, 110);
  lay('tools', 111, 24);
  stand('sinkBench', 93, 122);
  block(88, 104, 144, 16);
  stand('bottles', 234, 108);
  place(276, 124, 'up', 'write');
  place(112, 140, 'up', 'write');

  // One more desk, for a character of the user's own.
  stand('seatBack', 145, 201, 2);
  stand(['deskDark', ['screenLeft', 4, -18], ['laptopOpen', 48, -6], ['screenRight', 78, -18]], 108, 276);
  block(104, 232, 128, 40);
  const seat = { seatId: 'seat-6', x: x + 169, y: y + 180, facing: 'down' };
  house.seats.push({ ...seat, guests: around(seat, [[52, 10, 'left'], [-52, 10, 'right'], [34, -30, 'down']]) });
  stand('cooler', 9, 252);
  block(8, 216, 80, 32);
  stand('parcels', 15, 366);
  stand('stoolSeat', 66, 366);
  block(8, 328, 112, 40);
  house.things.push(['cauldron', x + 270, y + 258, y + 346]);
  block(272, 304, 96, 40);

  front(house, self);
  house.barDown(x, y + 9, y + MIDDLE_HEIGHT);
  house.block(x - 8, y, 16, MIDDLE_HEIGHT);
  // SUSI tries out the result at the bench.
  const bench = { x: x + 250, y: y + 258 };
  house.work.workbench = {
    ...bench, facing: 'left', move: 'try',
    guests: around(bench, [[56, -34, 'left'], [68, 20, 'left'], [-2, -62, 'down']]),
  };
}

// ── Corridors and outer walls ───────────────────────────

function corridors(house) {
  /** Benches and plants stand below the wall, so whoever sits there looks into the corridor. */
  const below = (wall, things) => {
    for (const [name, x, bottom] of things) {
      const { width } = house.picture(name);
      const bench = name.toLowerCase().includes('bench');
      house.stand(name, x, wall + bottom, bench ? 14 : 0);
      if (!bench) continue;
      for (const seat of [24, width - 27]) {
        house.places.push({ room: 'corridor', x: x + seat, y: wall + bottom - SITTING, facing: 'down', seated: true });
      }
    }
    const left = Math.min(...things.map(([, x]) => x));
    const right = Math.max(...things.map(([name, x]) => x + house.picture(name).width));
    const from = Math.floor((left - 8) / 16) * 16 + 8;
    house.block(from, wall, Math.ceil((right - from) / 16) * 16, 56);
  };
  below(TOP + CABIN, [['fern', 426, 57], ['bench', 483, 60], ['fern', 582, 57]]);
  below(TOP + CABIN, [['flowers2', 912, 60], ['redBench', 963, 60], ['flowers3', 1062, 60]]);
  below(TOP + CABIN, [['fern', 1386, 57], ['bench', 1443, 60], ['fern', 1542, 57]]);
  below(TOP + CABIN, [['flowers3', 1872, 60], ['redBench', 1923, 60], ['flowers2', 2022, 60]]);
  below(MIDDLE + MIDDLE_HEIGHT, [['fern', 1722, 57], ['bench', 1779, 60], ['fern', 1878, 57]]);
  below(MIDDLE + MIDDLE_HEIGHT, [['redBench', 2088, 60]]);
}

function outerWalls(house) {
  const [left, right] = [X(0), X(45)];
  house.barAcross(TOP + 9, left, right);
  house.barAcross(MIDDLE + 9, X(0), X(10));
  house.barAcross(MIDDLE + 9, X(12), X(27));
  house.barDown(left, TOP + 9, END);
  house.barDown(right, TOP + 9, END);
  house.barAcross(END, left, right);
}
