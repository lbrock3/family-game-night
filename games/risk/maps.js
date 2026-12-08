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

// United States, Europe and Duel Island: generated from the drawings in public/risk-geo.js
// (territories that touch there are neighbors here), plus sea crossings.

const usa = build({
  id: 'usa',
  name: "United States",
  desc: "42 states and regions, with Alaska and Hawaii across the sea.",
  continents: [
    { name: "Pacific", bonus: 3, color: '#5d8fd6', territories: [["Alaska", 98, 489], ["Hawaii", 292, 569], ["Washington", 85, 63], ["Oregon", 85, 134], ["California", 100, 275]] },
    { name: "Mountain West", bonus: 5, color: '#d99a4a', territories: [["Idaho", 188, 142], ["Montana", 269, 71], ["Wyoming", 304, 155], ["Nevada", 144, 229], ["Utah", 235, 233], ["Colorado", 338, 239], ["Arizona", 233, 338], ["New Mexico", 330, 336]] },
    { name: "Great Plains", bonus: 3, color: '#e0c84a', territories: [["North Dakota", 422, 61], ["South Dakota", 426, 126], ["Nebraska", 434, 187], ["Kansas", 458, 250], ["Oklahoma", 477, 313]] },
    { name: "Midwest", bonus: 5, color: '#6cab5a', territories: [["Minnesota", 527, 86], ["Iowa", 541, 176], ["Missouri", 558, 252], ["Wisconsin", 603, 121], ["Illinois", 613, 218], ["Michigan", 690, 149], ["Indiana", 664, 218], ["Ohio", 723, 212]] },
    { name: "South", bonus: 6, color: '#d9714a', territories: [["Texas", 448, 401], ["Arkansas", 559, 325], ["Louisiana", 561, 407], ["Mississippi", 605, 371], ["Alabama", 654, 371], ["Tennessee", 661, 306], ["Kentucky", 679, 271], ["Georgia", 711, 371], ["Florida", 742, 464]] },
    { name: "Northeast", bonus: 4, color: '#9d6cc9', territories: [["Carolinas", 781, 321], ["Virginias", 782, 266], ["Mid-Atlantic", 833, 235], ["Pennsylvania", 810, 197], ["New York", 845, 157], ["Southern New England", 904, 174], ["Northern New England", 933, 117]] },
  ],
  edges: [
    ["Washington", "Oregon"], ["Washington", "Idaho"], ["Oregon", "California"], ["Oregon", "Nevada"], ["Oregon", "Idaho"], ["California", "Nevada"], ["California", "Arizona"], ["Nevada", "Idaho"], ["Nevada", "Utah"], ["Nevada", "Arizona"], ["Idaho", "Montana"], ["Idaho", "Wyoming"], ["Idaho", "Utah"], ["Montana", "Wyoming"], ["Montana", "North Dakota"], ["Montana", "South Dakota"], ["Wyoming", "Utah"], ["Wyoming", "Colorado"], ["Wyoming", "South Dakota"], ["Wyoming", "Nebraska"], ["Utah", "Colorado"], ["Utah", "Arizona"], ["Colorado", "New Mexico"], ["Colorado", "Nebraska"], ["Colorado", "Kansas"], ["Colorado", "Oklahoma"], ["Arizona", "New Mexico"], ["New Mexico", "Oklahoma"], ["New Mexico", "Texas"], ["North Dakota", "South Dakota"], ["North Dakota", "Minnesota"], ["South Dakota", "Nebraska"], ["South Dakota", "Minnesota"], ["South Dakota", "Iowa"], ["Nebraska", "Kansas"], ["Nebraska", "Iowa"], ["Nebraska", "Missouri"], ["Kansas", "Oklahoma"], ["Kansas", "Missouri"], ["Oklahoma", "Texas"], ["Oklahoma", "Missouri"], ["Oklahoma", "Arkansas"], ["Texas", "Arkansas"], ["Texas", "Louisiana"], ["Minnesota", "Iowa"], ["Minnesota", "Wisconsin"], ["Iowa", "Missouri"], ["Iowa", "Wisconsin"], ["Iowa", "Illinois"], ["Missouri", "Illinois"], ["Missouri", "Kentucky"], ["Missouri", "Tennessee"], ["Missouri", "Arkansas"], ["Wisconsin", "Michigan"], ["Wisconsin", "Illinois"], ["Michigan", "Indiana"], ["Michigan", "Ohio"], ["Illinois", "Indiana"], ["Illinois", "Kentucky"], ["Indiana", "Ohio"], ["Indiana", "Kentucky"], ["Ohio", "Kentucky"], ["Ohio", "Virginias"], ["Ohio", "Pennsylvania"], ["Kentucky", "Tennessee"], ["Kentucky", "Virginias"], ["Tennessee", "Arkansas"], ["Tennessee", "Mississippi"], ["Tennessee", "Alabama"], ["Tennessee", "Georgia"], ["Tennessee", "Carolinas"], ["Tennessee", "Virginias"], ["Arkansas", "Louisiana"], ["Arkansas", "Mississippi"], ["Louisiana", "Mississippi"], ["Mississippi", "Alabama"], ["Alabama", "Georgia"], ["Alabama", "Florida"], ["Georgia", "Florida"], ["Georgia", "Carolinas"], ["Carolinas", "Virginias"], ["Virginias", "Mid-Atlantic"], ["Virginias", "Pennsylvania"], ["Mid-Atlantic", "Pennsylvania"], ["Mid-Atlantic", "New York"], ["Pennsylvania", "New York"], ["New York", "Southern New England"], ["New York", "Northern New England"], ["Southern New England", "Northern New England"],
    ["Alaska", "Washington", 'sea'], ["Hawaii", "California", 'sea'], ["Alaska", "Hawaii", 'sea'],
  ],
});

const europe = build({
  id: 'europe',
  name: "Europe",
  desc: "32 countries and regions from Iceland to the Urals.",
  continents: [
    { name: "British Isles", bonus: 2, color: '#4fb59a', territories: [["Ireland", 253, 303], ["Scotland", 293, 242], ["England", 326, 326]] },
    { name: "Nordic", bonus: 3, color: '#5d8fd6', territories: [["Iceland", 144, 119], ["Norway", 414, 182], ["Sweden", 479, 208], ["Finland", 604, 67], ["Denmark", 426, 263]] },
    { name: "Western Europe", bonus: 3, color: '#e0b84a', territories: [["Portugal", 256, 523], ["Spain", 325, 491], ["France", 352, 405], ["Benelux", 381, 357], ["Switzerland", 406, 413]] },
    { name: "Central Europe", bonus: 4, color: '#6cab5a', territories: [["Germany", 430, 344], ["Poland", 553, 349], ["Czechia", 480, 362], ["Austria", 441, 407], ["Hungary", 527, 414]] },
    { name: "Southern Europe", bonus: 4, color: '#d9714a', territories: [["Italy", 410, 441], ["Croatia", 493, 430], ["Bosnia", 512, 450], ["Serbia", 544, 450], ["Greece", 548, 528], ["Bulgaria", 617, 475], ["Romania", 617, 408]] },
    { name: "Eastern Europe", bonus: 4, color: '#9d6cc9', territories: [["Baltic States", 565, 281], ["Belarus", 628, 271], ["Ukraine", 683, 451], ["St. Petersburg", 685, 111], ["Moscow", 893, 214], ["Southern Russia", 798, 460], ["Turkey", 732, 532]] },
  ],
  edges: [
    ["Norway", "Sweden"], ["Norway", "Finland"], ["Sweden", "Finland"], ["Finland", "St. Petersburg"], ["Denmark", "Germany"], ["Portugal", "Spain"], ["Spain", "France"], ["France", "Benelux"], ["France", "Switzerland"], ["France", "Germany"], ["France", "Italy"], ["Benelux", "Germany"], ["Switzerland", "Germany"], ["Switzerland", "Austria"], ["Switzerland", "Italy"], ["Germany", "Poland"], ["Germany", "Czechia"], ["Germany", "Austria"], ["Poland", "Czechia"], ["Poland", "Baltic States"], ["Poland", "Belarus"], ["Poland", "Ukraine"], ["Czechia", "Austria"], ["Czechia", "Hungary"], ["Austria", "Hungary"], ["Austria", "Italy"], ["Austria", "Croatia"], ["Hungary", "Croatia"], ["Hungary", "Bosnia"], ["Hungary", "Serbia"], ["Hungary", "Romania"], ["Hungary", "Ukraine"], ["Italy", "Croatia"], ["Croatia", "Bosnia"], ["Bosnia", "Serbia"], ["Serbia", "Greece"], ["Serbia", "Bulgaria"], ["Serbia", "Romania"], ["Greece", "Bulgaria"], ["Greece", "Turkey"], ["Bulgaria", "Romania"], ["Bulgaria", "Turkey"], ["Romania", "Ukraine"], ["Baltic States", "Belarus"], ["Baltic States", "St. Petersburg"], ["Belarus", "Ukraine"], ["Belarus", "St. Petersburg"], ["Belarus", "Moscow"], ["Ukraine", "Moscow"], ["Ukraine", "Southern Russia"], ["St. Petersburg", "Moscow"], ["Moscow", "Southern Russia"], ["Southern Russia", "Turkey"], ["Scotland", "England"],
    ["Iceland", "Norway", 'sea'], ["Iceland", "Scotland", 'sea'], ["Ireland", "Scotland", 'sea'], ["Ireland", "England", 'sea'], ["Scotland", "Norway", 'sea'], ["England", "France", 'sea'], ["England", "Benelux", 'sea'], ["Denmark", "Norway", 'sea'], ["Denmark", "Sweden", 'sea'], ["Finland", "Baltic States", 'sea'], ["Sweden", "Baltic States", 'sea'], ["Italy", "Greece", 'sea'], ["Turkey", "Ukraine", 'sea'],
  ],
});

const duel = build({
  id: 'duel',
  name: "Duel Island",
  desc: "16 territories on one island — a quick map for 2 players.",
  continents: [
    { name: "Northwood", bonus: 2, color: '#6cab5a', territories: [["Pinehold", 340, 108], ["Frostgate", 497, 86], ["Elkridge", 598, 115], ["Timberfall", 501, 225]] },
    { name: "Eastmarsh", bonus: 2, color: '#4fb59a', territories: [["Reedwater", 733, 223], ["Fenbridge", 896, 330], ["Mirewatch", 824, 458], ["Heronmoor", 644, 304]] },
    { name: "Southdunes", bonus: 2, color: '#e0b84a', territories: [["Sandport", 706, 497], ["Dunecrest", 567, 491], ["Oasis", 436, 386], ["Sunreach", 352, 478]] },
    { name: "Westcliff", bonus: 2, color: '#9d8fc9', territories: [["Gullrock", 170, 190], ["Cliffhaven", 178, 279], ["Stormpoint", 198, 420], ["Saltmarsh", 346, 319]] },
  ],
  edges: [
    ["Pinehold", "Frostgate"], ["Pinehold", "Timberfall"], ["Pinehold", "Gullrock"], ["Pinehold", "Saltmarsh"], ["Frostgate", "Elkridge"], ["Frostgate", "Timberfall"], ["Elkridge", "Timberfall"], ["Elkridge", "Reedwater"], ["Elkridge", "Heronmoor"], ["Timberfall", "Heronmoor"], ["Timberfall", "Saltmarsh"], ["Reedwater", "Fenbridge"], ["Reedwater", "Heronmoor"], ["Fenbridge", "Mirewatch"], ["Fenbridge", "Heronmoor"], ["Mirewatch", "Heronmoor"], ["Mirewatch", "Sandport"], ["Heronmoor", "Sandport"], ["Heronmoor", "Oasis"], ["Sandport", "Dunecrest"], ["Sandport", "Oasis"], ["Dunecrest", "Oasis"], ["Dunecrest", "Sunreach"], ["Oasis", "Sunreach"], ["Oasis", "Saltmarsh"], ["Sunreach", "Stormpoint"], ["Sunreach", "Saltmarsh"], ["Gullrock", "Cliffhaven"], ["Gullrock", "Saltmarsh"], ["Cliffhaven", "Stormpoint"], ["Cliffhaven", "Saltmarsh"], ["Stormpoint", "Saltmarsh"],
    ["Timberfall", "Oasis", 'sea'], ["Saltmarsh", "Heronmoor", 'sea'],
  ],
});

const MAPS = { classic, usa, europe, islands, galaxy, duel };
module.exports = { MAPS };
