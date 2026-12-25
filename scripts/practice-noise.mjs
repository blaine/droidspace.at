// Unrelated work for a practice Space, the same on every run. It must never
// mention the greenhouse story, but it does share everyday words with it, such
// as clock, schedule, pump, run, wet and feed, in another sense.
// Each project: [key, people or places, four topics, a decision, a rejected
// alternative]. A topic is [title, question, answer]. {} becomes the place.
const projects = [
  [
    'buses',
    ['Harbour Road', 'Mill Lane', 'the Eastgate depot'],
    [
      [
        'Night bus missing at {}',
        'Why did the 23:10 bus vanish from the board at {}?',
        'The winter schedule was loaded with the summer calendar, so late departures were filtered out.',
      ],
      [
        'Ghost arrivals at {}',
        'The board at {} counts down to a bus that never comes. Where does it come from?',
        'A cancelled trip keeps its last position for twenty minutes. The board trusted the position more than the cancellation.',
      ],
      [
        'Route colours at {}',
        'Can people with colour blindness read the map at {}?',
        'Not reliably. Two of the lines differ only in hue, so we added a pattern to each.',
      ],
      [
        'Audio at {}',
        'Passengers near {} say the announcements overlap. Is that us?',
        'Yes. Two boards share one speaker and neither waits for the other.',
      ],
    ],
    'Show a cancelled trip as cancelled for ten minutes, then drop it from the board.',
    'Hide every trip without a live position. Rejected because most rural buses never report one.',
  ],
  [
    'chess',
    ['round one', 'the junior section', 'the final'],
    [
      [
        'Clock drift in {}',
        'Two players in {} lost a minute each. Is the chess clock wrong?',
        'The clock is right. The app added network delay to both sides after every move.',
      ],
      [
        'Pairings for {}',
        'Why did the same pair meet twice before {}?',
        'The late entry was given a new player number, so the earlier game was not recognised.',
      ],
      [
        'Draw offers in {}',
        'A draw offer in {} stayed on screen after a move. Should it?',
        'No. An offer ends when the opponent moves, and the client never cleared it.',
      ],
      [
        'Spectators in {}',
        'How far behind should the public board be in {}?',
        'Five moves. That is long enough to stop help from outside and short enough to follow.',
      ],
    ],
    'Use increments of five seconds in every section, so nobody has to claim a draw on time.',
    'Let arbiters edit a clock from their phone. Rejected after two of them changed the same game.',
  ],
  [
    'bicycles',
    ['the station rack', 'the park gate', 'the ferry pier'],
    [
      [
        'Track pump stolen at {}',
        'The pump at {} has gone again. Can we fix it to the wall?',
        'A short steel cable works. Leave enough slack to reach a valve on the far side of the stand.',
      ],
      [
        'Docks full at {}',
        'Why are riders told that {} has space when it is full?',
        'Two docks have broken sensors and always report empty.',
      ],
      [
        'Flat batteries at {}',
        'Half of the electric bikes at {} are flat by noon. What changed?',
        'The charger lost its timer after the power cut and only runs overnight.',
      ],
      [
        'Helmet hire at {}',
        'Do people borrow the helmets at {}?',
        'Hardly ever. Nine loans in a month, and three were not returned.',
      ],
    ],
    'Take a dock out of service after three failed reports in a row.',
    'Ask riders to report full racks by text message. Rejected because nobody had signal at the pier.',
  ],
  [
    'radio',
    ['the breakfast show', 'the evening concert', 'the phone-in'],
    [
      [
        'Dead air in {}',
        'There were eight seconds of silence in {}. What happened?',
        'The playlist reached a file with a very long name and the player skipped it without a word.',
      ],
      [
        'Jingle too loud in {}',
        'Listeners complain that the jingle in {} is louder than the speech. Can we match them?',
        'Yes. Measure loudness over the whole clip, not its peak.',
      ],
      [
        'Podcast feed for {}',
        'The podcast feed shows {} twice. Which copy is right?',
        'The second. The first was exported before the edit and never withdrawn.',
      ],
      [
        'Weather slot in {}',
        'Who writes the forecast that is read in {}?',
        'The duty producer copies it by hand at six. It is out of date by eight.',
      ],
    ],
    'Keep a thirty second music bed ready and start it after two seconds of silence.',
    'Alert the presenter by email when the player stops. Rejected because nobody reads mail on air.',
  ],
  [
    'library',
    ['the children’s room', 'the reading hall', 'the mobile van'],
    [
      [
        'Late fees in {}',
        'Families say they were charged for books returned on time to {}. Is that true?',
        'Yes. The drop box is emptied on Monday and the return is dated when it is scanned.',
      ],
      [
        'Wet books in {}',
        'A box of books in {} came back wet. Can they be saved?',
        'Freeze them the same day, then dry them flat. Warm air makes the pages cockle.',
      ],
      [
        'Search spelling in {}',
        'The catalogue in {} finds nothing for a name with an accent. Why?',
        'The index kept the accent and the keyboard has none. Both sides now drop it.',
      ],
      [
        'Quiet hours in {}',
        'Did quiet hours change how many people visit {}?',
        'Visits stayed the same and stays became longer, by about twenty minutes.',
      ],
    ],
    'Date a return from the last time the drop box was empty, never from the scan.',
    'Stop charging late fees altogether. Rejected by the council until next year’s budget.',
  ],
  [
    'bakery',
    ['the rye starter', 'the morning rolls', 'the seeded loaf'],
    [
      [
        'Sour smell from {}',
        'There is a sharp smell from {} after a warm weekend. Should we throw it out?',
        'No. Feed it twice a day until Wednesday and the smell goes.',
      ],
      [
        'Flat tops on {}',
        'Why do the tops collapse on {}?',
        'They prove for too long while the second oven heats up. Start that oven first.',
      ],
      [
        'Labels for {}',
        'Does the allergen label for {} have to list sesame?',
        'Yes, even as a trace. The same tins are used for both.',
      ],
      [
        'Orders for {}',
        'Shops order {} until midnight. Can we close orders sooner?',
        'Closing at eight costs four orders a week and saves an hour every night.',
      ],
    ],
    'Close shop orders at eight in the evening, Sundays included.',
    'Bake to forecast without any orders. Rejected after a week of heavy waste.',
  ],
  [
    'museum',
    ['the clock tower', 'the ship gallery', 'the coin cabinet'],
    [
      [
        'Lift queue for {}',
        'Visitors wait twenty minutes for the lift to {}. Can we spread them out?',
        'Timed tickets every quarter of an hour cut the queue to four minutes.',
      ],
      [
        'Guide text for {}',
        'The audio guide to {} stops halfway. Is the file damaged?',
        'No. It was cut at three minutes by the old upload limit.',
      ],
      [
        'Light level in {}',
        'How bright may the lamps be in {}?',
        'Fifty lux for paper and cloth. Metal and stone can take more.',
      ],
      [
        'School visits to {}',
        'Teachers ask for a worksheet about {}. Do we have one?',
        'Only for older pupils. The one for ages seven to nine is a draft.',
      ],
    ],
    'Sell timed tickets at weekends only and leave weekday visits open.',
    'Replace the lift with a guided climb. Rejected because of access rules.',
  ],
  [
    'invoices',
    ['the Lisbon office', 'the freelance team', 'the print shop'],
    [
      [
        'Rounding for {}',
        'Totals for {} are one cent out. Where is it lost?',
        'Tax is rounded on every line and again on the sum. Round only the sum.',
      ],
      [
        'Duplicate bill from {}',
        'We paid {} twice in March. How did that pass?',
        'The second bill had a space in its number, so it looked new.',
      ],
      [
        'Currency for {}',
        'Which exchange rate applies to {}?',
        'The rate on the invoice date, published by the central bank.',
      ],
      [
        'Reminders to {}',
        'Can we stop chasing {} for bills that are already settled?',
        'Yes. The bank file arrives at noon and the reminders ran at nine.',
      ],
    ],
    'Send payment reminders in the afternoon, after the bank file has loaded.',
    'Match payments by amount alone. Rejected because many bills are for the same sum.',
  ],
  [
    'orchestra',
    ['the brass section', 'the spring tour', 'the youth choir'],
    [
      [
        'Rehearsal room for {}',
        'The hall double-booked {} again. Who holds the diary?',
        'Two people do. The hall reads the paper one and we read the shared one.',
      ],
      [
        'Page turns for {}',
        'Can the tablets turn pages by foot for {}?',
        'Yes, but the pedal goes to sleep after ten minutes. Turn that off first.',
      ],
      [
        'Tuning note for {}',
        'Which pitch should {} tune to?',
        'A at 442. The organ in the second hall cannot go lower.',
      ],
      [
        'Travel for {}',
        'Is the van big enough for {}?',
        'Not with the harp. Hire a second one or send the harp ahead.',
      ],
    ],
    'Keep one shared diary and give the hall a login to it.',
    'Rehearse in two smaller rooms. Rejected because the players could not hear each other.',
  ],
  [
    'telescope',
    ['the north dome', 'the comet survey', 'the open night'],
    [
      [
        'Blurred frames from {}',
        'Every tenth frame from {} is blurred. Is it the mount?',
        'It is the fan. It starts every few minutes and shakes the tube.',
      ],
      [
        'Lost images from {}',
        'We are missing an hour of images from {}. Can we get them back?',
        'No. The disk was full and the camera kept overwriting one file.',
      ],
      [
        'Dew on the lens in {}',
        'The lens fogs up in {} after midnight. What helps?',
        'A heater band on the lowest setting. Anything more blurs the stars.',
      ],
      [
        'Star names in {}',
        'Which catalogue do we use for labels in {}?',
        'The common name if there is one, and the Hipparcos number if not.',
      ],
    ],
    'Stop the fan while the shutter is open and let the camera warm up.',
    'Throw blurred frames away automatically. Rejected because it also removed the comet.',
  ],
]

const handoff = (key, title) => [
  'Handoff: ' + key,
  'Result: found the cause of "' + title + '" and told the team.',
  (citation) => 'Evidence: ' + citation + ' explains it.',
  'Open question: does it also happen elsewhere?',
  'Next action: look again in two weeks.',
]
/**
 * One batch per project and place. Publish the first half before the story and
 * the rest after it. Half of the decisions fall on each side. The later ones
 * are cited most, so an overview of recent or much cited work leads to them.
 */
export const batches = [0, 1, 2].flatMap((n) =>
  projects.map(([key, places, topics, decision, alternative], i) => {
    const fill = (text) => text.replaceAll('{}', places[n])
    const decided = n === (i % 2 ? 2 : 0)
    const title = fill(topics[0][0])
    return {
      key: key + '-' + n,
      exchanges: topics.map(([title, prompt, reply]) => ({
        title: fill(title),
        prompt: fill(prompt),
        reply,
      })),
      ...(decided && { decision, alternative, commit: 'Fix: ' + title }),
      ...((n === 1 || (decided && n)) && { handoff: handoff(key, title) }),
      notes:
        decided && n
          ? [
              'Checked again a week later at ' + places[n] + '. The cause was the same.',
              'Three more people reported "' + title + '" before the fix went out.',
            ]
          : [],
    }
  }),
)

/** Issues for the Linear app: [number, title, description, comment]. */
export const issues = [
  [
    21,
    'Schedule page loads twice on phones',
    'The timetable flashes and then loads again.',
    'Only on the first visit after an update.',
  ],
  [
    22,
    'Export pump sizes as a table',
    'The bicycle shop wants every pump and its fitting in one file.',
    'A spreadsheet is fine.',
  ],
  [
    23,
    'Wrong time zone on tour dates',
    'The spring tour shows one hour early in Lisbon.',
    'The server clock is in London.',
  ],
  [
    24,
    'Allow longer file names',
    'The player skips a file if its name has over 80 letters.',
    'The archive has forty of these.',
  ],
  [
    25,
    'Print two labels per page',
    'Allergen labels waste half of every sheet.',
    'The cutter needs a margin of five millimetres.',
  ],
  [
    26,
    'Remember the last search',
    'The catalogue forgets the search when you go back.',
    'Readers at the desk ask about this every day.',
  ],
]
const words =
  /\b(benches|bench|seedlings?|greenhouse|glasshouse|mist|moisture|probe|nozzle|reservoir|trays?|compost|roots?|watering|soil|taps?|shed|heatwave)\b/i
const strayed = JSON.stringify([projects, issues]).match(words)
if (strayed) throw Error('Unrelated work mentions the story: ' + strayed[0])
