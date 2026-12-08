// Maps for Risk. Each map: continents (name, bonus armies, color), territories (name,
// continent, x/y on a 1000×620 drawing) and connections. A connection marked 'sea' is drawn
// dashed; 'wrap' goes off one edge of the drawing and comes back on the other
// (Alaska–Kamchatka). Territories are numbered by their order in the list.

function build(spec) {
  const index = {};
  const territories = [];
  spec.continents.forEach((c, ci) => {
    for (const [name, x, y] of c.territories) {
      index[name] = territories.length;
      territories.push({ name, c: ci, x, y });
    }
  });
  const neighbors = territories.map(() => []);
  const edges = [];
  for (const e of spec.edges) {
    const [a, b, kind] = e;
    const ia = index[a];
    const ib = index[b];
    if (ia === undefined || ib === undefined) throw new Error(`Map ${spec.id}: unknown territory in ${a}–${b}`);
    if (neighbors[ia].includes(ib)) throw new Error(`Map ${spec.id}: ${a}–${b} listed twice`);
    neighbors[ia].push(ib);
    neighbors[ib].push(ia);
    edges.push([ia, ib, kind || null]);
  }
  return {
    id: spec.id,
    name: spec.name,
    desc: spec.desc,
    theme: spec.theme || 'world',
    continents: spec.continents.map((c) => ({ name: c.name, bonus: c.bonus, color: c.color, members: c.territories.map(([n]) => index[n]) })),
    territories,
    neighbors,
    edges,
  };
}

const classic = build({
  id: 'classic',
  name: 'Classic World',
  desc: '42 territories, 6 continents — the original board.',
  continents: [
    { name: 'North America', bonus: 5, color: '#e0b84a', territories: [
      ['Alaska', 60, 85], ['Northwest Territory', 165, 75], ['Greenland', 330, 45], ['Alberta', 140, 145], ['Ontario', 230, 150],
      ['Quebec', 315, 140], ['Western US', 150, 225], ['Eastern US', 255, 235], ['Central America', 180, 310]] },
    { name: 'South America', bonus: 2, color: '#d9714a', territories: [
      ['Venezuela', 250, 370], ['Peru', 245, 455], ['Brazil', 330, 420], ['Argentina', 270, 545]] },
    { name: 'Europe', bonus: 5, color: '#5d8fd6', territories: [
      ['Iceland', 425, 100], ['Great Britain', 420, 180], ['Scandinavia', 515, 90], ['Northern Europe', 505, 180],
      ['Western Europe', 440, 265], ['Southern Europe', 525, 255], ['Ukraine', 600, 150]] },
    { name: 'Africa', bonus: 3, color: '#b0874f', territories: [
      ['North Africa', 465, 360], ['Egypt', 560, 335], ['East Africa', 610, 420], ['Congo', 535, 450], ['South Africa', 560, 545], ['Madagascar', 655, 520]] },
    { name: 'Asia', bonus: 7, color: '#6cab5a', territories: [
      ['Ural', 690, 125], ['Siberia', 765, 80], ['Yakutsk', 855, 60], ['Kamchatka', 945, 80], ['Irkutsk', 840, 140], ['Mongolia', 850, 210],
      ['Japan', 955, 215], ['Afghanistan', 675, 220], ['China', 790, 265], ['Middle East', 630, 300], ['India', 720, 330], ['Siam', 805, 355]] },
    { name: 'Australia', bonus: 2, color: '#9d6cc9', territories: [
      ['Indonesia', 820, 440], ['New Guinea', 915, 425], ['Western Australia', 845, 540], ['Eastern Australia', 945, 530]] },
  ],
  edges: [
    ['Alaska', 'Northwest Territory'], ['Alaska', 'Alberta'], ['Alaska', 'Kamchatka', 'wrap'],
    ['Northwest Territory', 'Alberta'], ['Northwest Territory', 'Ontario'], ['Northwest Territory', 'Greenland', 'sea'],
    ['Greenland', 'Ontario', 'sea'], ['Greenland', 'Quebec', 'sea'], ['Greenland', 'Iceland', 'sea'],
    ['Alberta', 'Ontario'], ['Alberta', 'Western US'],
    ['Ontario', 'Western US'], ['Ontario', 'Eastern US'], ['Ontario', 'Quebec'],
    ['Quebec', 'Eastern US'], ['Western US', 'Eastern US'], ['Western US', 'Central America'], ['Eastern US', 'Central America'],
    ['Central America', 'Venezuela'],
    ['Venezuela', 'Peru'], ['Venezuela', 'Brazil'], ['Peru', 'Brazil'], ['Peru', 'Argentina'], ['Brazil', 'Argentina'],
    ['Brazil', 'North Africa', 'sea'],
    ['Iceland', 'Great Britain', 'sea'], ['Iceland', 'Scandinavia', 'sea'],
    ['Great Britain', 'Scandinavia', 'sea'], ['Great Britain', 'Northern Europe', 'sea'], ['Great Britain', 'Western Europe', 'sea'],
    ['Scandinavia', 'Northern Europe', 'sea'], ['Scandinavia', 'Ukraine'],
    ['Northern Europe', 'Ukraine'], ['Northern Europe', 'Southern Europe'], ['Northern Europe', 'Western Europe'],
    ['Western Europe', 'Southern Europe'], ['Western Europe', 'North Africa', 'sea'],
    ['Southern Europe', 'Ukraine'], ['Southern Europe', 'Middle East'], ['Southern Europe', 'Egypt', 'sea'], ['Southern Europe', 'North Africa', 'sea'],
    ['Ukraine', 'Middle East'], ['Ukraine', 'Afghanistan'], ['Ukraine', 'Ural'],
    ['North Africa', 'Egypt'], ['North Africa', 'East Africa'], ['North Africa', 'Congo'],
    ['Egypt', 'Middle East'], ['Egypt', 'East Africa'],
    ['East Africa', 'Congo'], ['East Africa', 'South Africa'], ['East Africa', 'Madagascar', 'sea'], ['East Africa', 'Middle East', 'sea'],
    ['Congo', 'South Africa'], ['South Africa', 'Madagascar', 'sea'],
    ['Ural', 'Siberia'], ['Ural', 'China'], ['Ural', 'Afghanistan'],
    ['Siberia', 'Yakutsk'], ['Siberia', 'Irkutsk'], ['Siberia', 'Mongolia'], ['Siberia', 'China'],
    ['Yakutsk', 'Kamchatka'], ['Yakutsk', 'Irkutsk'],
    ['Kamchatka', 'Irkutsk'], ['Kamchatka', 'Mongolia'], ['Kamchatka', 'Japan', 'sea'],
    ['Irkutsk', 'Mongolia'], ['Mongolia', 'Japan', 'sea'], ['Mongolia', 'China'],
    ['Afghanistan', 'China'], ['Afghanistan', 'India'], ['Afghanistan', 'Middle East'],
    ['China', 'Siam'], ['China', 'India'], ['Middle East', 'India'], ['India', 'Siam'],
    ['Siam', 'Indonesia', 'sea'],
    ['Indonesia', 'New Guinea', 'sea'], ['Indonesia', 'Western Australia', 'sea'],
    ['New Guinea', 'Eastern Australia', 'sea'], ['New Guinea', 'Western Australia', 'sea'],
    ['Western Australia', 'Eastern Australia'],
  ],
});

const islands = build({
  id: 'islands',
  name: 'Island Kingdoms',
  desc: '25 territories on 5 islands linked by sea lanes. A shorter game, good for 2–4 players.',
  theme: 'sea',
  continents: [
    { name: 'North Isle', bonus: 3, color: '#8fb7d9', territories: [
      ['Snowcap', 110, 165], ['Frostmere', 160, 85], ['Pinecrest', 265, 70], ['Wolfden', 205, 155], ['Icehaven', 305, 140]] },
    { name: 'Sun Coast', bonus: 3, color: '#e3b55a', territories: [
      ['Sunspire', 650, 160], ['Goldsand', 705, 85], ['Coralbay', 810, 65], ['Palmreach', 760, 150], ['Driftwood', 875, 140]] },
    { name: 'Heartland', bonus: 5, color: '#6fae62', territories: [
      ['Highcastle', 480, 190], ['Oakfield', 390, 250], ['Millbrook', 570, 250], ['Kingsgate', 480, 290],
      ['Stonebridge', 400, 345], ['Riverend', 560, 345], ['Mossvale', 480, 405]] },
    { name: 'Ember Isles', bonus: 2, color: '#d9704f', territories: [
      ['Ashport', 150, 430], ['Cinderfall', 245, 465], ['Lavaridge', 125, 530], ['Smokehollow', 230, 555]] },
    { name: 'Mist Atoll', bonus: 2, color: '#a687c9', territories: [
      ['Fogwatch', 760, 440], ['Pearlshore', 865, 460], ['Tidepool', 780, 545], ['Shellreef', 885, 550]] },
  ],
  edges: [
    ['Frostmere', 'Pinecrest'], ['Frostmere', 'Wolfden'], ['Frostmere', 'Snowcap'], ['Pinecrest', 'Wolfden'], ['Pinecrest', 'Icehaven'],
    ['Wolfden', 'Icehaven'], ['Wolfden', 'Snowcap'],
    ['Goldsand', 'Coralbay'], ['Goldsand', 'Palmreach'], ['Goldsand', 'Sunspire'], ['Coralbay', 'Palmreach'], ['Coralbay', 'Driftwood'],
    ['Palmreach', 'Driftwood'], ['Palmreach', 'Sunspire'],
    ['Highcastle', 'Oakfield'], ['Highcastle', 'Millbrook'], ['Highcastle', 'Kingsgate'], ['Oakfield', 'Kingsgate'], ['Millbrook', 'Kingsgate'],
    ['Oakfield', 'Stonebridge'], ['Millbrook', 'Riverend'], ['Kingsgate', 'Stonebridge'], ['Kingsgate', 'Riverend'], ['Kingsgate', 'Mossvale'],
    ['Stonebridge', 'Mossvale'], ['Riverend', 'Mossvale'],
    ['Ashport', 'Cinderfall'], ['Ashport', 'Lavaridge'], ['Cinderfall', 'Smokehollow'], ['Lavaridge', 'Smokehollow'], ['Cinderfall', 'Lavaridge'],
    ['Fogwatch', 'Pearlshore'], ['Fogwatch', 'Tidepool'], ['Pearlshore', 'Shellreef'], ['Tidepool', 'Shellreef'], ['Pearlshore', 'Tidepool'],
    ['Icehaven', 'Highcastle', 'sea'], ['Wolfden', 'Oakfield', 'sea'], ['Icehaven', 'Sunspire', 'sea'], ['Sunspire', 'Highcastle', 'sea'],
    ['Sunspire', 'Millbrook', 'sea'], ['Snowcap', 'Ashport', 'sea'], ['Stonebridge', 'Cinderfall', 'sea'], ['Riverend', 'Fogwatch', 'sea'],
    ['Driftwood', 'Pearlshore', 'sea'], ['Smokehollow', 'Tidepool', 'sea'],
  ],
});

const galaxy = build({
  id: 'galaxy',
  name: 'Galaxy',
  desc: '28 planets in 6 star systems joined by hyperspace lanes. Hold the Sol system for a big bonus.',
  theme: 'space',
  continents: [
    { name: 'Sol', bonus: 5, color: '#f0c419', territories: [
      ['Saturn', 500, 195], ['Venus', 415, 275], ['Earth', 500, 285], ['Mars', 585, 275], ['Jupiter', 500, 380]] },
    { name: 'Andromeda', bonus: 2, color: '#e86fa7', territories: [
      ['Andra', 140, 75], ['Bellis', 245, 85], ['Corvo', 130, 170], ['Dyne', 235, 175]] },
    { name: 'Orion', bonus: 2, color: '#5ec6e8', territories: [
      ['Rigel', 760, 80], ['Vega', 860, 75], ['Lyra', 770, 175], ['Nova', 870, 170]] },
    { name: 'Nebula', bonus: 3, color: '#9b7be0', territories: [
      ['Haze', 85, 290], ['Wisp', 185, 270], ['Gloom', 135, 365], ['Shade', 230, 350], ['Murk', 75, 445]] },
    { name: 'Comet Belt', bonus: 3, color: '#f08a4b', territories: [
      ['Blaze', 815, 290], ['Spark', 910, 265], ['Ember', 855, 365], ['Flare', 935, 350], ['Cinder', 920, 445]] },
    { name: 'Black Hole Reach', bonus: 3, color: '#8a93a6', territories: [
      ['Void', 395, 495], ['Abyss', 500, 465], ['Rift', 605, 495], ['Echo', 445, 570], ['Pulse', 560, 570]] },
  ],
  edges: [
    ['Saturn', 'Venus'], ['Saturn', 'Mars'], ['Saturn', 'Earth'], ['Venus', 'Earth'], ['Mars', 'Earth'], ['Venus', 'Jupiter'], ['Mars', 'Jupiter'], ['Earth', 'Jupiter'],
    ['Andra', 'Bellis'], ['Andra', 'Corvo'], ['Bellis', 'Dyne'], ['Corvo', 'Dyne'], ['Bellis', 'Corvo'],
    ['Rigel', 'Vega'], ['Rigel', 'Lyra'], ['Vega', 'Nova'], ['Lyra', 'Nova'], ['Vega', 'Lyra'],
    ['Haze', 'Wisp'], ['Haze', 'Gloom'], ['Wisp', 'Shade'], ['Gloom', 'Shade'], ['Gloom', 'Murk'], ['Haze', 'Murk'],
    ['Blaze', 'Spark'], ['Blaze', 'Ember'], ['Spark', 'Flare'], ['Ember', 'Flare'], ['Flare', 'Cinder'], ['Ember', 'Cinder'],
    ['Void', 'Abyss'], ['Abyss', 'Rift'], ['Void', 'Echo'], ['Rift', 'Pulse'], ['Echo', 'Pulse'], ['Abyss', 'Echo'], ['Abyss', 'Pulse'],
    ['Dyne', 'Saturn', 'sea'], ['Bellis', 'Rigel', 'sea'], ['Lyra', 'Saturn', 'sea'], ['Corvo', 'Wisp', 'sea'], ['Nova', 'Spark', 'sea'],
    ['Shade', 'Venus', 'sea'], ['Blaze', 'Mars', 'sea'], ['Murk', 'Void', 'sea'], ['Cinder', 'Rift', 'sea'], ['Jupiter', 'Abyss', 'sea'],
  ],
});

const MAPS = { classic, islands, galaxy };
module.exports = { MAPS };
