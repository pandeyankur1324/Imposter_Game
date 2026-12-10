(function (root) {
  // Each category holds pairs of similar words. One word goes to the crew, the other to the imposter.
  const WORDS = {
    Drinks: [
      ['Coca-Cola', 'Fanta'], ['Coca-Cola', 'Pepsi'], ['Tea', 'Coffee'], ['Latte', 'Cappuccino'],
      ['Lemonade', 'Orange Juice'], ['Beer', 'Wine'], ['Milkshake', 'Smoothie'], ['Sprite', '7Up'],
      ['Hot Chocolate', 'Coffee'], ['Iced Tea', 'Lemonade'],
    ],
    Food: [
      ['Pizza', 'Burger'], ['Pasta', 'Noodles'], ['Burger', 'Sandwich'], ['Pancake', 'Waffle'],
      ['Ice Cream', 'Frozen Yogurt'], ['Butter', 'Margarine'], ['Sushi', 'Sashimi'], ['Taco', 'Burrito'],
      ['Chips', 'Fries'], ['Cake', 'Cupcake'], ['Chocolate', 'Caramel'], ['Cookie', 'Biscuit'],
    ],
    Fruits: [
      ['Apple', 'Pear'], ['Orange', 'Tangerine'], ['Strawberry', 'Raspberry'], ['Lemon', 'Lime'],
      ['Banana', 'Plantain'], ['Watermelon', 'Melon'], ['Mango', 'Peach'], ['Grapes', 'Cherries'],
    ],
    Animals: [
      ['Lion', 'Tiger'], ['Dog', 'Wolf'], ['Crocodile', 'Alligator'], ['Rabbit', 'Hare'],
      ['Frog', 'Toad'], ['Dolphin', 'Shark'], ['Horse', 'Donkey'], ['Crow', 'Raven'],
      ['Sheep', 'Goat'], ['Butterfly', 'Moth'], ['Bee', 'Wasp'], ['Leopard', 'Cheetah'],
    ],
    Places: [
      ['Beach', 'Desert'], ['Hospital', 'Clinic'], ['School', 'College'], ['Library', 'Bookstore'],
      ['Castle', 'Palace'], ['Mall', 'Market'], ['Airport', 'Train Station'], ['Zoo', 'Aquarium'],
      ['Cinema', 'Theater'], ['Hotel', 'Hostel'], ['Lake', 'Pond'], ['Gym', 'Stadium'],
    ],
    Transport: [
      ['Bus', 'Tram'], ['Bicycle', 'Scooter'], ['Helicopter', 'Airplane'], ['Ship', 'Submarine'],
      ['Train', 'Metro'], ['Motorcycle', 'Moped'], ['Taxi', 'Limousine'], ['Truck', 'Van'],
    ],
    'Tech & Brands': [
      ['iPhone', 'Samsung'], ['Netflix', 'YouTube'], ['Facebook', 'Instagram'], ['Google', 'Bing'],
      ['Laptop', 'Tablet'], ['Xbox', 'PlayStation'], ['WhatsApp', 'Telegram'], ['Amazon', 'eBay'],
      ['Spotify', 'Apple Music'], ['Twitter', 'Snapchat'], ['Windows', 'Linux'], ['Zoom', 'Skype'],
    ],
    Sports: [
      ['Football', 'Rugby'], ['Tennis', 'Badminton'], ['Basketball', 'Volleyball'], ['Cricket', 'Baseball'],
      ['Swimming', 'Diving'], ['Golf', 'Mini Golf'], ['Boxing', 'Wrestling'], ['Skiing', 'Snowboarding'],
      ['Hockey', 'Lacrosse'], ['Chess', 'Checkers'],
    ],
    Household: [
      ['Spoon', 'Fork'], ['Sofa', 'Armchair'], ['Pillow', 'Cushion'], ['Mug', 'Cup'],
      ['Shampoo', 'Soap'], ['Fridge', 'Freezer'], ['Candle', 'Lamp'], ['Towel', 'Napkin'],
      ['Broom', 'Mop'], ['Blanket', 'Duvet'],
    ],
    Clothing: [
      ['Jeans', 'Leggings'], ['Jacket', 'Coat'], ['Sneakers', 'Boots'], ['Scarf', 'Shawl'],
      ['Hat', 'Cap'], ['Socks', 'Stockings'], ['T-Shirt', 'Polo'], ['Sandals', 'Flip-Flops'],
    ],
    Nature: [
      ['Sun', 'Moon'], ['River', 'Stream'], ['Mountain', 'Hill'], ['Forest', 'Jungle'],
      ['Rain', 'Snow'], ['Thunder', 'Lightning'], ['Ocean', 'Lake'], ['Cave', 'Tunnel'],
    ],
    Entertainment: [
      ['Harry Potter', 'Lord of the Rings'], ['Batman', 'Superman'], ['Mario', 'Sonic'],
      ['Star Wars', 'Star Trek'], ['Guitar', 'Violin'], ['Piano', 'Keyboard'],
      ['Movie', 'TV Show'], ['Disney', 'Pixar'], ['Opera', 'Musical'], ['Comic', 'Novel'],
    ],
    Jobs: [
      ['Doctor', 'Nurse'], ['Teacher', 'Professor'], ['Chef', 'Baker'], ['Police', 'Detective'],
      ['Pilot', 'Astronaut'], ['Lawyer', 'Judge'], ['Singer', 'Rapper'], ['Actor', 'Comedian'],
      ['Plumber', 'Electrician'], ['Farmer', 'Gardener'], ['Dentist', 'Surgeon'], ['Engineer', 'Architect'],
    ],
    Marvel: [
      ['Thor', 'Iron Man'], ['Iron Man', 'Captain America'], ['Hulk', 'Thing'], ['Spider-Man', 'Ant-Man'],
      ['Black Widow', 'Black Panther'], ['Thanos', 'Loki'], ['Doctor Strange', 'Scarlet Witch'],
      ['Hawkeye', 'Green Arrow'], ['Wolverine', 'Deadpool'], ['Mjolnir', 'Captain America\'s Shield'],
      ['Groot', 'Rocket'], ['Vision', 'Ultron'], ['Avengers', 'Guardians of the Galaxy'], ['Asgard', 'Wakanda'],
    ],
    'DC & Superheroes': [
      ['Batman', 'Iron Man'], ['Superman', 'Thor'], ['Wonder Woman', 'Captain Marvel'], ['Flash', 'Quicksilver'],
      ['Aquaman', 'Namor'], ['Joker', 'Harley Quinn'], ['Green Lantern', 'Nova'], ['Robin', 'Nightwing'],
      ['Catwoman', 'Black Cat'], ['Justice League', 'Avengers'], ['Gotham', 'Metropolis'], ['Lex Luthor', 'Doctor Doom'],
    ],
    'Movies & Series': [
      ['Titanic', 'Avatar'], ['Inception', 'Interstellar'], ['Friends', 'How I Met Your Mother'],
      ['Breaking Bad', 'Narcos'], ['Game of Thrones', 'The Witcher'], ['Jurassic Park', 'King Kong'],
      ['The Lion King', 'Madagascar'], ['Frozen', 'Tangled'], ['Toy Story', 'Cars'], ['Shrek', 'Kung Fu Panda'],
      ['Money Heist', 'Squid Game'], ['Sholay', 'Deewar'], ['3 Idiots', 'Chhichhore'], ['Dangal', 'Chak De India'],
      ['The Office', 'Parks and Recreation'], ['Stranger Things', 'Dark'],
    ],
    'Cartoons & Anime': [
      ['Tom', 'Jerry'], ['Mickey Mouse', 'Donald Duck'], ['Doraemon', 'Shin-chan'], ['Naruto', 'Goku'],
      ['SpongeBob', 'Patrick'], ['Bugs Bunny', 'Daffy Duck'], ['Pikachu', 'Charizard'], ['Scooby-Doo', 'Snoopy'],
      ['Chhota Bheem', 'Motu Patlu'], ['Luffy', 'Ichigo'], ['Popeye', 'Bluto'], ['Homer Simpson', 'Peter Griffin'],
    ],
    'Video Games': [
      ['Minecraft', 'Roblox'], ['Fortnite', 'PUBG'], ['FIFA', 'PES'], ['Pac-Man', 'Tetris'],
      ['Zelda', 'Skyrim'], ['Call of Duty', 'Battlefield'], ['GTA', 'Red Dead Redemption'], ['Among Us', 'Fall Guys'],
      ['Mario Kart', 'Crash Bandicoot'], ['Candy Crush', 'Subway Surfers'], ['League of Legends', 'Dota'],
      ['Pokemon', 'Digimon'],
    ],
    Music: [
      ['Beatles', 'Rolling Stones'], ['Taylor Swift', 'Adele'], ['Eminem', 'Drake'], ['Michael Jackson', 'Prince'],
      ['Guitar', 'Ukulele'], ['Drums', 'Tabla'], ['Rock', 'Metal'], ['Pop', 'Disco'], ['Arijit Singh', 'Atif Aslam'],
      ['Headphones', 'Earbuds'], ['Concert', 'Festival'], ['Flute', 'Clarinet'],
    ],
    Countries: [
      ['India', 'Pakistan'], ['USA', 'Canada'], ['Australia', 'New Zealand'], ['Japan', 'China'],
      ['Spain', 'Portugal'], ['Sweden', 'Norway'], ['Brazil', 'Argentina'], ['Egypt', 'Morocco'],
      ['Switzerland', 'Austria'], ['Thailand', 'Vietnam'], ['UK', 'Ireland'], ['Dubai', 'Qatar'],
    ],
    Cities: [
      ['Paris', 'London'], ['New York', 'Los Angeles'], ['Mumbai', 'Delhi'], ['Tokyo', 'Seoul'],
      ['Rome', 'Athens'], ['Sydney', 'Melbourne'], ['Bangalore', 'Hyderabad'], ['Venice', 'Amsterdam'],
      ['Las Vegas', 'Miami'], ['Singapore', 'Hong Kong'], ['Kolkata', 'Chennai'], ['Berlin', 'Vienna'],
    ],
    Landmarks: [
      ['Eiffel Tower', 'Big Ben'], ['Taj Mahal', 'Red Fort'], ['Statue of Liberty', 'Christ the Redeemer'],
      ['Pyramids', 'Sphinx'], ['Colosseum', 'Parthenon'], ['Great Wall', 'Petra'], ['Burj Khalifa', 'Empire State Building'],
      ['Golden Gate Bridge', 'Brooklyn Bridge'], ['Niagara Falls', 'Victoria Falls'], ['Mount Everest', 'K2'],
    ],
    'Indian Food': [
      ['Biryani', 'Pulao'], ['Samosa', 'Kachori'], ['Dosa', 'Uttapam'], ['Naan', 'Roti'],
      ['Paneer', 'Tofu'], ['Gulab Jamun', 'Rasgulla'], ['Jalebi', 'Imarti'], ['Chai', 'Coffee'],
      ['Pav Bhaji', 'Vada Pav'], ['Butter Chicken', 'Tikka Masala'], ['Idli', 'Dhokla'], ['Lassi', 'Chaas'],
    ],
    'Festivals & Holidays': [
      ['Diwali', 'Holi'], ['Christmas', 'Easter'], ['Halloween', 'Thanksgiving'], ['Eid', 'Ramadan'],
      ['New Year', 'Birthday'], ['Wedding', 'Engagement'], ['Raksha Bandhan', 'Bhai Dooj'], ['Valentine\'s Day', 'Mother\'s Day'],
      ['Fireworks', 'Sparklers'], ['Carnival', 'Parade'],
    ],
    Science: [
      ['Atom', 'Molecule'], ['Gravity', 'Magnetism'], ['Telescope', 'Microscope'], ['Volcano', 'Earthquake'],
      ['Star', 'Planet'], ['Comet', 'Asteroid'], ['Virus', 'Bacteria'], ['Oxygen', 'Hydrogen'],
      ['DNA', 'RNA'], ['Battery', 'Generator'], ['Mars', 'Venus'], ['Black Hole', 'Supernova'],
    ],
    Mythology: [
      ['Zeus', 'Odin'], ['Thor', 'Hercules'], ['Rama', 'Krishna'], ['Hanuman', 'Garuda'],
      ['Shiva', 'Vishnu'], ['Ganesha', 'Kartikeya'], ['Poseidon', 'Neptune'], ['Athena', 'Artemis'],
      ['Dragon', 'Phoenix'], ['Mermaid', 'Siren'], ['Vampire', 'Werewolf'], ['Ghost', 'Zombie'],
    ],
    'Body & Health': [
      ['Heart', 'Lungs'], ['Elbow', 'Knee'], ['Doctor', 'Pharmacist'], ['Yoga', 'Pilates'],
      ['Fever', 'Cold'], ['Vitamin', 'Protein'], ['Wrist', 'Ankle'], ['Skin', 'Hair'],
      ['Gym', 'Jogging'], ['Tooth', 'Nail'],
    ],
    'School & Office': [
      ['Pen', 'Pencil'], ['Notebook', 'Diary'], ['Stapler', 'Paper Clip'], ['Eraser', 'Whiteboard'],
      ['Exam', 'Quiz'], ['Principal', 'Teacher'], ['Meeting', 'Presentation'], ['Email', 'Message'],
      ['Printer', 'Scanner'], ['Boss', 'Manager'], ['Homework', 'Project'], ['Backpack', 'Briefcase'],
    ],
  };

  function randInt(n) { return Math.floor(Math.random() * n); }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = randInt(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Returns { category, civWord, impWord }. The imposter gets a similar word and is never told.
  function pickWords(category) {
    const cats = Object.keys(WORDS);
    const cat = category && WORDS[category] ? category : cats[randInt(cats.length)];
    const pair = WORDS[cat][randInt(WORDS[cat].length)];
    const flip = Math.random() < 0.5;
    return { category: cat, civWord: pair[flip ? 1 : 0], impWord: pair[flip ? 0 : 1] };
  }

  function normalize(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  function sameWord(a, b) {
    const x = normalize(a), y = normalize(b);
    return x.length > 0 && x === y;
  }

  // votes: { voterId: targetId }. Returns { counts, eliminatedId } where eliminatedId is null on a tie.
  function tally(votes, playerIds) {
    const counts = {};
    playerIds.forEach((id) => (counts[id] = 0));
    Object.values(votes).forEach((t) => { if (t in counts) counts[t]++; });
    let max = 0;
    Object.values(counts).forEach((c) => { if (c > max) max = c; });
    const top = playerIds.filter((id) => counts[id] === max);
    return { counts, eliminatedId: max > 0 && top.length === 1 ? top[0] : null };
  }

  // Why a clue is not allowed, or null when fine.
  function clueProblem(text, ownWord, previousClues) {
    const t = String(text || '').trim();
    if (!t) return 'Type a clue first.';
    if (/\s/.test(t)) return 'A clue must be a single word.';
    if (t.length > 24) return 'That clue is too long.';
    if (sameWord(t, ownWord)) return "You can't say your own word.";
    if (previousClues.some((c) => sameWord(c, t))) return 'That clue was already used.';
    return null;
  }

  // What a finished vote means. Returns { winner, reason } when the game is over,
  // otherwise { alive } with the players who carry on to the next round.
  // guess is the caught imposter's last guess, or null when there was none.
  function settleVote({ mode, lastGuess, imposterIds, alive, eliminatedId, guess, civWord }) {
    const caught = !!eliminatedId && imposterIds.includes(eliminatedId);
    const stole = caught && guess !== null && sameWord(guess, civWord);
    const several = imposterIds.length > 1;
    const caughtReason = !lastGuess ? 'The imposter was caught!'
      : guess === null ? 'The imposter was caught and did not guess the word.'
        : 'The imposter was caught and guessed wrong.';

    if (mode !== 'elimination') {
      if (!caught) {
        return { winner: 'imposter', reason: eliminatedId ? 'The group voted out an innocent player.' : 'The vote ended in a tie, so nobody was caught.' };
      }
      if (stole) return { winner: 'imposter', reason: 'The imposter was caught but guessed the secret word and stole the win!' };
      return { winner: 'crew', reason: caughtReason };
    }

    if (stole) return { winner: 'imposter', reason: 'An imposter was caught but guessed the secret word and stole the win!' };
    const left = eliminatedId ? alive.filter((x) => x !== eliminatedId) : alive.slice();
    const impLeft = imposterIds.filter((x) => left.includes(x)).length;
    const crewLeft = left.length - impLeft;
    if (impLeft === 0) return { winner: 'crew', reason: several ? 'Every imposter has been caught!' : caughtReason };
    if (impLeft >= crewLeft) {
      return {
        winner: 'imposter',
        reason: several
          ? 'The imposters now match the crew in number. The imposters took over!'
          : 'Only two players are left and the imposter is still hiding. The imposter outlasted the crew!',
      };
    }
    return { alive: left };
  }

  const api = { WORDS, shuffle, pickWords, normalize, sameWord, tally, clueProblem, settleVote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ImposterShared = api;
})(typeof window !== 'undefined' ? window : globalThis);
