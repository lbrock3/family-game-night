// The trail: real places along the Oregon Trail with approximate distances (miles between
// stops), what kind of stop each is, and a few lines of history to hear when you talk to
// people there. All text here is written for Family Game Night.

// kind: 'town' | 'river' | 'fort' | 'landmark' | 'end'
// river: { depth: [min, max] feet in a dry spring, ferry: dollars or 0, guide: true if a guide can be hired }
const STOPS = {
  independence: { name: 'Independence, Missouri', kind: 'town', scene: 'town', talk: [
    'A storekeeper says: "Buy more food than you think you need. There are no grocers between here and Fort Kearney."',
    'An old trapper tells you: "Leave by May. Start too early and the grass is too short for your oxen. Start too late and the snow catches you in the mountains."',
    'A family from Ohio says they are taking 1,000 pounds of flour. "That sounds like a lot until you have five mouths to feed for five months."'] },
  kansas: { name: 'Kansas River crossing', kind: 'river', scene: 'river', river: { depth: [2.5, 5.5], width: [600, 800], ferry: 5 }, talk: [
    'A ferryman says: "Five dollars and I\'ll take you across dry. Folks who try to save the money sometimes lose a lot more."',
    'You hear that spring rains can raise the river two feet overnight.'] },
  bigblue: { name: 'Big Blue River crossing', kind: 'river', scene: 'river', river: { depth: [1.5, 4], width: [180, 260], ferry: 0 }, talk: [
    'A woman washing clothes says: "No ferry here. Most folks wait for the water to go down, then ford it."',
    'Someone has carved "Gone to Oregon" into a tree by the bank.'] },
  kearney: { name: 'Fort Kearney', kind: 'fort', scene: 'fort', price: 1.25, talk: [
    'A soldier says the fort was built to protect travelers on the trail along the Platte River.',
    'A clerk tells you: "From here the trail follows the Platte for hundreds of miles. Flat and dull, but there\'s water."',
    'A man warns that cholera is common along the Platte. "Boil your water if you can."'] },
  chimney: { name: 'Chimney Rock', kind: 'landmark', scene: 'chimney', talk: [
    'A traveler says you can see Chimney Rock for days before you reach it, like a church steeple on the prairie.',
    'Some people carve their names in the soft rock at the bottom.'] },
  laramie: { name: 'Fort Laramie', kind: 'fort', scene: 'fort', price: 1.5, talk: [
    'A trader says: "This is the last good place to fix your wagon before the mountains."',
    'You hear that many families leave furniture and heavy trunks here to lighten their wagons.',
    'A Lakota man is here trading buffalo robes for cloth and tools.'] },
  indrock: { name: 'Independence Rock', kind: 'landmark', scene: 'dome', talk: [
    'A guide says: "If you\'re here by the Fourth of July, you\'re on schedule to beat the snow."',
    'Thousands of names are painted and carved on the big rock. People call it "the Register of the Desert."'] },
  southpass: { name: 'South Pass', kind: 'landmark', scene: 'pass', talk: [
    'A traveler says: "It doesn\'t look like much, but you just crossed the Continental Divide. From here the rivers run to the Pacific."',
    'Someone tells you about a shortcut to the Green River. "Saves days, but there\'s no water for 50 miles."'] },
  greenriver: { name: 'Green River crossing', kind: 'river', scene: 'river', river: { depth: [10, 20], width: [350, 450], ferry: 10 }, talk: [
    'A ferryman charges ten dollars. "Too deep to ford here, friend."',
    'You hear that several wagons tipped over in the current last week.'] },
  bridger: { name: 'Fort Bridger', kind: 'fort', scene: 'fort', price: 1.75, talk: [
    'A blacksmith says this trading post was started by the mountain man Jim Bridger.',
    'A trader says: "The longer road through here has more grass and water than the shortcut."'] },
  soda: { name: 'Soda Springs', kind: 'landmark', scene: 'springs', talk: [
    'Bubbling springs here taste like soda water. Some travelers add sugar and drink it like lemonade.',
    'A man says one spring shoots water up every few seconds. People call it Steamboat Spring.'] },
  fthall: { name: 'Fort Hall', kind: 'fort', scene: 'fort', price: 2, talk: [
    'A clerk says: "Some people turn south from here to California. You\'re still headed for Oregon, I hope."',
    'A trader tells you the next part of the trail follows the Snake River through dry, rocky country.'] },
  snake: { name: 'Snake River crossing', kind: 'river', scene: 'river', river: { depth: [5, 10], width: [900, 1100], ferry: 0, guide: true }, talk: [
    'A Shoshone man offers to guide your wagon across for 3 sets of clothing. "I know where the bottom is good."',
    'A traveler says the Snake is the most dangerous crossing on the trail.'] },
  boise: { name: 'Fort Boise', kind: 'fort', scene: 'fort', price: 2.25, talk: [
    'A worker at the fort says salmon are plentiful in the river this time of year.',
    'You hear the Blue Mountains are steep and the trees are thick. "Bring an axe."'] },
  bluemtns: { name: 'Blue Mountains', kind: 'landmark', scene: 'mountains', talk: [
    'A traveler says: "You can go north to Fort Walla Walla, or head straight for The Dalles."',
    'Pine trees are so thick here that some families have to cut a path for their wagons.'] },
  wallawalla: { name: 'Fort Walla Walla', kind: 'fort', scene: 'fort', price: 2.5, talk: [
    'A missionary tells you about the Whitman mission that once stood near here.',
    'A trader says the Columbia River is only a few days away.'] },
  dalles: { name: 'The Dalles', kind: 'landmark', scene: 'river', talk: [
    'This is the end of the wagon road along the Columbia. From here you can float your wagon down the river, or pay the toll for the Barlow Road over Mount Hood.',
    'A man says: "The river is faster, but the rapids have taken many wagons. The road is slow and steep, but it\'s dry."'] },
  willamette: { name: 'Willamette Valley, Oregon', kind: 'end', scene: 'valley', talk: [] },
};

// Where you can go from each stop, and how far it is.
const ROUTES = {
  independence: [['kansas', 102]],
  kansas: [['bigblue', 83]],
  bigblue: [['kearney', 119]],
  kearney: [['chimney', 250]],
  chimney: [['laramie', 86]],
  laramie: [['indrock', 190]],
  indrock: [['southpass', 102]],
  southpass: [['greenriver', 57, 'Take the shortcut to the Green River'], ['bridger', 125, 'Go to Fort Bridger']],
  greenriver: [['soda', 144]],
  bridger: [['soda', 162]],
  soda: [['fthall', 57]],
  fthall: [['snake', 182]],
  snake: [['boise', 113]],
  boise: [['bluemtns', 160]],
  bluemtns: [['wallawalla', 55, 'Go to Fort Walla Walla'], ['dalles', 125, 'Head for The Dalles']],
  wallawalla: [['dalles', 120]],
  dalles: [['willamette', 100, 'Float down the Columbia River'], ['willamette', 100, 'Take the Barlow Road (toll)']],
};
// Rough country (slower travel, colder nights)
const MOUNTAINS = new Set(['southpass', 'greenriver', 'bridger', 'soda', 'bluemtns', 'wallawalla', 'dalles']);
const BARLOW_TOLL = 30;

const OCCUPATIONS = {
  banker: { name: 'a banker from Boston', short: 'Banker', money: 1600, bonus: 1 },
  carpenter: { name: 'a carpenter from Ohio', short: 'Carpenter', money: 800, bonus: 2 },
  farmer: { name: 'a farmer from Illinois', short: 'Farmer', money: 400, bonus: 3 },
};

// Store prices at Independence (forts charge more)
const PRICES = { oxen: 40, food: 0.2, clothing: 10, ammo: 2, wheel: 10, axle: 10, tongue: 10 };
const UNITS = { oxen: 'yoke', food: 'lb', clothing: 'set', ammo: 'box of 20', wheel: 'wheel', axle: 'axle', tongue: 'tongue' };

const ILLNESSES = ['exhaustion', 'a fever', 'dysentery', 'measles', 'cholera', 'typhoid', 'a cold'];
const INJURIES = ['a broken arm', 'a broken leg', 'a snakebite'];

const NAMES = ['Abigail', 'Ezra', 'Martha', 'Jedediah', 'Clara', 'Silas', 'Hannah', 'Amos', 'Lydia', 'Josiah', 'Sarah', 'Caleb', 'Eliza', 'Thomas', 'Ruth', 'Henry', 'Mary', 'Samuel', 'Emma', 'Levi', 'Nellie', 'Asa', 'Jane', 'Willis'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

module.exports = { STOPS, ROUTES, MOUNTAINS, BARLOW_TOLL, OCCUPATIONS, PRICES, UNITS, ILLNESSES, INJURIES, NAMES, MONTHS };
