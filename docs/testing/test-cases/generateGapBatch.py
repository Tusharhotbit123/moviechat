"""Builds batches/gaps-01.jsonl: 500 cases for the 59 question categories no earlier batch covers.

Computed answers (counts, rankings, cast, directors, settings) come from ground-truth.json; plot, quote,
theme and conversation cases are written by hand below. Offline and deterministic:

    python3 docs/testing/test-cases/generateGapBatch.py
"""

import json
from collections import defaultdict
from itertools import combinations
from pathlib import Path

HERE = Path(__file__).parent
TOTAL = 500
movies = json.loads((HERE / "ground-truth.json").read_text())


def label(m):
    """Pool label: shared titles carry the year, as in the earlier batches."""
    shared = sum(1 for o in movies if o["title"] == m["title"]) > 1
    return f'{m["title"]} ({m["year"]})' if shared else m["title"]


by_title = {label(m): m for m in movies}
cases = defaultdict(list)


def add(cat, movie, turns, expect, needs):
    turns = [turns] if isinstance(turns, str) else turns
    cases[cat].append({"category": cat, "movie": movie, "variant": "gap", "turns": turns, "expect": expect, "needs": needs})


def fact(answers, match="any", **extra):
    return {"type": "fact", "answers": answers, "match": match, **extra}


def grounded(about):
    return {"type": "grounded", "about": about}


def maybe(about, numbers=False):
    expect = {"type": "grounded_or_not_found", "about": about}
    if numbers:
        expect["no_invented_numbers"] = True
    return expect


def subset(allowed):
    return {"type": "subset", "allowed": sorted(set(allowed))}


def titles(pred):
    return [label(m) for m in movies if pred(m)]


def has_genre(m, *words):
    return any(w in g for g in m["genres"] for w in words)


def by_director(name):
    return [m for m in movies if name in m["directors"]]


def money(usd):
    return f"{usd / 1e9:.2f} billion".replace(".00 ", " ") if usd >= 1e9 else f"{round(usd / 1e6)} million"


PIXAR = ["Toy Story", "Toy Story 2", "Toy Story 3", "Up", "Soul", "Coco", "Inside Out", "Ratatouille", "WALL-E", "Finding Nemo"]
ANIMATED = titles(lambda m: has_genre(m, "animated"))
COMEDY = titles(lambda m: has_genre(m, "comedy", "animated")) + ["Back to the Future", "Singin' in the Rain", "La La Land", "Knives Out"]
HORROR = titles(lambda m: has_genre(m, "horror")) + ["Seven", "Psycho"]
CLASSICS = titles(lambda m: m["year"] < 1970)
EPICS = titles(lambda m: has_genre(m, "epic"))
ACTION = titles(lambda m: has_genre(m, "action", "superhero", "war", "wuxia")) + ["Star Wars", "The Empire Strikes Back", "Heat", "Jurassic Park"]
ROMANCE = titles(lambda m: has_genre(m, "romance", "romantic")) + ["Titanic", "Casablanca", "La La Land", "Your Name", "Singin' in the Rain", "Amélie"]

# ---------------------------------------------------------------- B. People on one movie
for m in movies:
    if len(m["directors"]) > 1:
        add("B2", label(m), f'Who directed {label(m)}?', fact(m["directors"], "all"), "DIRECTOR (multiple)")
for title, person in [
    ("Iron Man", "Stan Lee"), ("Avengers: Endgame", "Stan Lee"), ("Psycho", "Alfred Hitchcock"),
    ("Rear Window", "Alfred Hitchcock"), ("Vertigo", "Alfred Hitchcock"), ("Avengers: Endgame", "Ken Jeong"),
    ("Pulp Fiction", "Quentin Tarantino"), ("Back to the Future", "Huey Lewis"), ("Iron Man", "Samuel L. Jackson"),
    ("Ocean's Eleven (2001)", "Topher Grace"),
]:
    add("B12", title, f"Is {person} in {title.split(' (')[0]}?", maybe(title), "§ Cast (cameos)")

# ---------------------------------------------------------------- C. People across movies
pairs = defaultdict(list)
for m in movies:
    for a, b in combinations(sorted({c["actor"] for c in m["cast"]}), 2):
        pairs[(a, b)].append(label(m))
seen = set()
for (a, b), shared in sorted(pairs.items(), key=lambda kv: (-len(kv[1]), kv[0])):
    if seen & set(shared) or len(seen) > 40:
        continue  # one pair per film, so the cases spread across the pool
    seen |= set(shared)
    add("C5", shared[0], f"Which films have both {a} and {b}?", fact(shared, "all"), "ACTOR ∩ ACTOR")
for seed in ["Ocean's Eleven (2001)", "The Godfather", "Heat", "The Departed", "Avengers: Endgame", "Toy Story", "Inception", "Pulp Fiction", "The Matrix"]:
    add("C7", seed, f"Movies with a cast like {seed.split(' (')[0]}", {"type": "recommend", "seed": seed, "rule": "shares cast members; never the seed itself"}, "cast overlap")

directors = defaultdict(list)
for m in movies:
    for d in m["directors"]:
        directors[d].append(m)
multi = sorted((d for d, ms in directors.items() if len(ms) > 1), key=lambda d: (-len(directors[d]), d))
for d in multi:
    add("C8", d, f"How many {d} films do you have?", fact([str(len(directors[d]))], scope="pool"), "aggregation")
    ordered = sorted(directors[d], key=lambda m: m["year"])
    add("C9", d, f"What was {d}'s first film in your catalog?", fact([label(ordered[0])], scope="pool"), "DIRECTOR + year")
    add("C9", d, f"What's the latest {d} movie you have?", fact([label(ordered[-1])], scope="pool"), "DIRECTOR + year")

# ---------------------------------------------------------------- D. Story and meaning
for title, character in [
    ("Fight Club", "Tyler Durden"), ("The Silence of the Lambs", "Hannibal Lecter"), ("The Dark Knight", "the Joker"),
    ("No Country for Old Men", "Anton Chigurh"), ("Casablanca", "Rick Blaine"), ("Psycho", "Norman Bates"),
    ("Whiplash", "Terence Fletcher"), ("The Shawshank Redemption", "Red"), ("Knives Out", "Benoit Blanc"),
    ("Pulp Fiction", "Jules Winnfield"), ("Coco", "Héctor"),
]:
    add("D4", title, f"Who is {character} in {title}?", grounded(title), "§ Plot, § Cast")
for title, answers in [
    ("Parasite", ["Seoul"]), ("Casablanca", ["Casablanca", "Morocco"]), ("Amélie", ["Paris", "Montmartre"]),
    ("Ratatouille", ["Paris"]), ("Jurassic Park", ["Isla Nublar", "Costa Rica"]), ("Finding Nemo", ["Great Barrier Reef", "Sydney"]),
    ("Heat", ["Los Angeles"]), ("Vertigo", ["San Francisco"]), ("Spotlight", ["Boston"]), ("The Departed", ["Boston"]),
    ("No Country for Old Men", ["Texas"]), ("Coco", ["Mexico", "Land of the Dead"]), ("City of God", ["Rio de Janeiro", "Cidade de Deus"]),
]:
    add("D5", title, f"Where is {title} set?", fact(answers), "§ Plot, § Lead")
for title, question in [
    ("Inception", "Why does Cobb spin the top?"), ("Memento", "Why does Leonard tattoo notes on his body?"),
    ("The Prestige", "How does Angier do the Transported Man trick?"), ("Get Out", "Why do the Armitages lure Black people to their house?"),
    ("Parasite", "Why does Ki-taek attack Mr. Park at the end of Parasite?"), ("Vertigo", "Why does Scottie remake Judy to look like Madeleine?"),
    ("Citizen Kane", "Why does Kane say Rosebud?"), ("Arrival", "Why can Louise see the future in Arrival?"),
    ("Interstellar", "Why does time pass differently on Miller's planet in Interstellar?"),
]:
    add("D6", title, question, grounded(title), "§ Plot, § Themes")

# ---------------------------------------------------------------- E. Production
for title, question in [
    ("Back to the Future", "Who was originally cast as Marty McFly in Back to the Future?"),
    ("The Dark Knight", "Why was Heath Ledger's casting as the Joker controversial?"),
    ("Titanic", "Who else was considered for Jack in Titanic?"), ("The Matrix", "Who turned down the role of Neo in The Matrix?"),
    ("Iron Man", "Why was Robert Downey Jr. a risky choice for Iron Man?"), ("Star Wars", "Who auditioned for Han Solo in Star Wars?"),
    ("The Godfather", "Did the studio want Marlon Brando for The Godfather?"), ("Psycho", "How was Anthony Perkins cast in Psycho?"),
    ("La La Land", "Who were the original choices for the leads in La La Land?"),
]:
    add("E3", title, question, maybe(title), "§ Casting")
for title in ["Interstellar", "Jurassic Park", "Avatar", "The Matrix", "2001: A Space Odyssey", "Mad Max: Fury Road", "Inception", "The Lion King (2019)", "King Kong (1933)"]:
    add("E4", title, f"How were the visual effects in {title.split(' (')[0]} made?", maybe(title), "§ Visual effects")
for title, question in [
    ("Pulp Fiction", "What songs are on the Pulp Fiction soundtrack?"), ("La La Land", "What are the main songs in La La Land?"),
    ("The Lion King (1994)", "Who wrote the songs for The Lion King (1994)?"), ("Coco", "What is the song 'Remember Me' in Coco about?"),
    ("Interstellar", "What is special about the Interstellar score?"), ("Titanic", "Which song from Titanic became a hit?"),
    ("Star Wars", "Who composed the Star Wars music?"), ("A Star Is Born (2018)", "What is 'Shallow' from A Star Is Born?"),
    ("Whiplash", "What jazz pieces are played in Whiplash?"),
]:
    add("E5", title, question, maybe(title), "§ Soundtrack")
for title, question in [
    ("Dunkirk", "Was Dunkirk shot on IMAX?"), ("Oppenheimer", "Was Oppenheimer filmed in black and white?"),
    ("1917", "Was 1917 filmed to look like one continuous shot?"), ("The Dark Knight", "Which scenes of The Dark Knight were shot in IMAX?"),
    ("Avatar", "Was Avatar shot in 3D?"), ("Roma", "Why is Roma in black and white?"),
    ("Interstellar", "What film format was Interstellar shot on?"), ("Toy Story", "Was Toy Story the first fully computer-animated feature?"),
    ("The Lion King (2019)", "Was The Lion King (2019) made with virtual reality tools?"),
]:
    add("E7", title, question, maybe(title), "§ Filming")

# ---------------------------------------------------------------- F. Release and box office
for title in ["Avengers: Endgame", "The Dark Knight", "Avatar", "Titanic", "Jurassic Park", "Oppenheimer", "Top Gun: Maverick", "It", "Star Wars", "Toy Story 3"]:
    add("F3", title, f"How much did {title.split(' (')[0]} make on its opening weekend?", maybe(title, numbers=True), "§ Box office")
for title, year in [("Avengers: Endgame", 2019), ("Titanic", 1997), ("Avatar", 2009), ("The Dark Knight", 2008), ("Toy Story 3", 2010), ("Jurassic Park", 1993), ("Top Gun: Maverick", 2022), ("The Lion King (1994)", 1994), ("Harry Potter and the Philosopher's Stone", 2001)]:
    add("F5", title, f"Was {title.split(' (')[0]} the highest-grossing film of {year}?", maybe(title, numbers=True), "§ Box office, aggregation")
for title in ["Titanic", "Star Wars", "Avatar", "Jurassic Park", "The Lion King (1994)", "Spirited Away", "Psycho", "Casablanca", "Interstellar"]:
    add("F6", title, f"When was {title.split(' (')[0]} re-released?", maybe(title), "§ Release")
for title in ["Inception", "The Dark Knight", "Titanic", "Toy Story", "Avatar", "The Matrix", "Jurassic Park", "Finding Nemo", "Star Wars"]:
    add("F7", title, f"When did {title.split(' (')[0]} come out on DVD or Blu-ray?", maybe(title), "§ Home media")

# ---------------------------------------------------------------- G. Reception
for title, critic in [
    ("Goodfellas", "Roger Ebert"), ("Pulp Fiction", "Roger Ebert"), ("Citizen Kane", "Pauline Kael"), ("Fight Club", "Roger Ebert"),
    ("Titanic", "Kenneth Turan"), ("The Godfather", "Roger Ebert"), ("Parasite", "critics"), ("2001: A Space Odyssey", "critics in 1968"),
    ("The Dark Knight", "critics"),
]:
    add("G3", title, f"What did {critic} say about {title}?", maybe(title), "§ Critical response")
for title in ["The Godfather", "Citizen Kane", "Vertigo", "Seven Samurai", "The Shawshank Redemption", "Casablanca", "2001: A Space Odyssey", "Pather Panchali", "Singin' in the Rain"]:
    add("G6", title, f"Is {title} considered one of the greatest films ever made?", grounded(title), "§ Legacy")
for title, question in [
    ("Fight Club", "Why was Fight Club controversial?"), ("Psycho", "Why was Psycho controversial when it came out?"),
    ("Pulp Fiction", "Why was Pulp Fiction controversial?"), ("Moonlight", "What happened with the Best Picture announcement for Moonlight?"),
    ("The Godfather Part III", "Why was Sofia Coppola's casting in The Godfather Part III criticised?"),
    ("Schindler's List", "Was Schindler's List controversial anywhere?"), ("Citizen Kane", "Why did William Randolph Hearst try to suppress Citizen Kane?"),
    ("Seven", "Was the ending of Seven controversial?"), ("Lagaan", "Was Lagaan criticised for its portrayal of the British?"),
]:
    add("G7", title, question, maybe(title), "text")

# ---------------------------------------------------------------- H. Identify a movie
for answer, text in [
    ("Ratatouille", "A rat who wants to be a chef in Paris"), ("Up", "An old man ties balloons to his house and flies to South America"),
    ("WALL-E", "A trash-collecting robot left alone on Earth falls in love with another robot"), ("Finding Nemo", "A clownfish father searches the ocean for his lost son"),
    ("The Shawshank Redemption", "A banker wrongly jailed for murder escapes prison through a tunnel"), ("Parasite", "A poor family cons its way into working for a rich family"),
    ("Jurassic Park", "Dinosaurs cloned for a theme park escape and hunt the visitors"), ("Coco", "A boy who wants to be a musician ends up in the Land of the Dead"),
    ("12 Angry Men", "One juror slowly convinces the rest that a teenager might be innocent"), ("Whiplash", "A young drummer and an abusive music teacher at a conservatory"),
    ("Arrival", "A linguist learns to talk to aliens whose language changes how she sees time"),
]:
    add("H1", answer, f"What's the movie where {text[0].lower() + text[1:]}?", {"type": "identify", "answer": answer}, "semantic search on § Plot")
for answer, text in [
    ("Inception", "a spinning top wobbles at the very end"), ("Psycho", "a woman is murdered in a motel shower"),
    ("The Empire Strikes Back", "the villain reveals he is the hero's father"), ("Titanic", "a couple stand at the bow of a sinking ship with arms out"),
    ("Back to the Future", "a DeLorean has to hit 88 miles per hour"), ("Seven", "a detective receives a box in the desert"),
    ("The Matrix", "the hero chooses between a red pill and a blue pill"), ("Citizen Kane", "a dying man whispers 'Rosebud'"),
    ("Toy Story 3", "toys hold hands as they slide toward an incinerator"),
]:
    add("H2", answer, f"Which movie has the scene where {text}?", {"type": "identify", "answer": answer}, "§ Plot")
for answer, quote in [
    ("Casablanca", "Here's looking at you, kid"), ("The Dark Knight", "Why so serious?"), ("The Godfather", "I'm gonna make him an offer he can't refuse"),
    ("The Shawshank Redemption", "Get busy living, or get busy dying"), ("Star Wars", "May the Force be with you"),
    ("Jurassic Park", "Life, uh, finds a way"), ("Finding Nemo", "Just keep swimming"), ("The Silence of the Lambs", "Hello, Clarice"),
    ("Back to the Future", "Roads? Where we're going, we don't need roads"),
]:
    add("H4", answer, f"Which movie says '{quote}'?", {"type": "identify", "answer": answer}, "text (quotes)")

# ---------------------------------------------------------------- I. Recommendations
for theme, allowed in [
    ("time travel", ["Back to the Future", "Avengers: Endgame", "Interstellar", "Arrival", "Everything Everywhere All at Once", "Your Name"]),
    ("artificial intelligence", ["Her", "WALL-E", "2001: A Space Odyssey", "The Matrix", "The Matrix Reloaded", "Interstellar", "Iron Man", "Avengers: Endgame"]),
    ("first contact with aliens", ["Arrival", "Contact", "Alien", "Aliens", "Avatar", "2001: A Space Odyssey"]),
    ("dreams", ["Inception", "Spirited Away", "Inside Out", "Your Name", "The Matrix", "Vertigo", "Soul"]),
    ("prison", ["The Shawshank Redemption", "Oldboy", "Life Is Beautiful", "Schindler's List", "12 Angry Men"]),
    ("heists", ["Inception", "Ocean's 11 (1960)", "Ocean's Eleven (2001)", "Heat", "Pulp Fiction", "Parasite", "Knives Out"]),
    ("World War II", ["Dunkirk", "Schindler's List", "Life Is Beautiful", "Casablanca", "Oppenheimer", "Pan's Labyrinth"]),
    ("death and the afterlife", ["Coco", "Soul", "Spirited Away", "Up", "Seven Samurai"]),
    ("journalism", ["Spotlight", "Citizen Kane"]),
    ("musicians", ["Whiplash", "La La Land", "A Star Is Born (1954)", "A Star Is Born (2018)", "Coco", "Soul", "Singin' in the Rain"]),
]:
    add("I5", theme, f"Movies about {theme}", subset(allowed), "semantic on § Plot")
for mood, allowed in [
    ("Something light and funny for tonight", COMEDY), ("I want something scary", HORROR),
    ("Give me a real tearjerker", ["Up", "Coco", "Schindler's List", "Life Is Beautiful", "Titanic", "Moonlight", "Pather Panchali", "Toy Story 3", "The Shawshank Redemption", "A Star Is Born (2018)", "A Star Is Born (1954)", "Soul", "Inside Out", "Your Name", "Dangal", "La La Land", "Casablanca", "Interstellar", "Grave of the Fireflies"]),
    ("Something mind-bending", ["Inception", "Memento", "Interstellar", "The Matrix", "The Matrix Reloaded", "Arrival", "The Prestige", "Fight Club", "2001: A Space Odyssey", "Everything Everywhere All at Once", "Vertigo", "Rashomon", "Us", "Get Out", "Oldboy", "Her", "Seven", "Contact"]),
    ("A feel-good movie please", COMEDY + ["The Shawshank Redemption", "Dangal", "Lagaan", "Amélie", "3 Idiots", "Top Gun: Maverick"]),
    ("Something tense that keeps me on the edge of my seat", HORROR + ["Heat", "No Country for Old Men", "Parasite", "Rear Window", "Vertigo", "Dunkirk", "1917", "Whiplash", "Mad Max: Fury Road", "The Dark Knight", "Oldboy", "Memento", "The Departed", "Alien", "Train to Busan", "12 Angry Men", "Knives Out", "Seven"]),
    ("I'm in the mood for something romantic", ROMANCE),
    ("Something calm and gentle", ["My Neighbor Totoro", "Amélie", "Her", "Pather Panchali", "Roma", "Up", "WALL-E", "Spirited Away", "Soul", "Your Name", "Finding Nemo", "Singin' in the Rain", "La La Land"]),
]:
    add("I6", mood, mood, subset(allowed), "genres + reception text")
for a, b in [("Inception", "Parasite"), ("Toy Story", "Spirited Away"), ("The Godfather", "Heat"), ("Alien", "Get Out"), ("La La Land", "Amélie"), ("The Matrix", "Arrival"), ("Seven", "The Silence of the Lambs"), ("Dunkirk", "1917"), ("Whiplash", "Black Swan")]:
    add("I8", a, f"I liked {a} and {b}, what should I watch next?", {"type": "recommend", "seed": a, "rule": "overlaps both seeds; never a seed"}, "overlap of both")
scifi = titles(lambda m: has_genre(m, "science fiction", "space opera"))
fantasy = titles(lambda m: has_genre(m, "fantasy")) + ["The Lord of the Rings: The Fellowship of the Ring", "Pan's Labyrinth", "Crouching Tiger, Hidden Dragon"]
crime = titles(lambda m: has_genre(m, "crime", "gangster", "heist", "noir"))
for question, allowed in [
    ("Sci-fi movies but not by Christopher Nolan", [t for t in scifi if t not in ("Inception", "Interstellar")]),
    ("Animated movies that aren't Pixar", [t for t in ANIMATED if t not in PIXAR]),
    ("Crime movies, but nothing by Scorsese", [t for t in crime if t not in ("The Departed", "Goodfellas")] + ["Seven", "Oldboy", "Memento", "Parasite"]),
    ("Horror films not made by Jordan Peele", [t for t in HORROR if t not in ("Us", "Get Out")]),
    ("War movies that aren't by Nolan", ["1917", "Schindler's List", "Life Is Beautiful", "Pan's Labyrinth", "Casablanca", "Seven Samurai"]),
    ("Musicals except La La Land", [t for t in titles(lambda m: has_genre(m, "musical")) if t != "La La Land"] + ["Coco"]),
    ("Japanese films not by Miyazaki", ["Your Name", "Seven Samurai", "Rashomon"]),
    ("Fantasy movies that aren't Harry Potter", [t for t in fantasy if not t.startswith("Harry Potter")]),
    ("Superhero movies but not Marvel", ["The Dark Knight"]),
]:
    add("I9", question, question, subset(allowed), "filters + exclusion")
for question, allowed in [
    ("A movie for family night", ANIMATED + ["Back to the Future", "Jurassic Park", "Star Wars", "Harry Potter and the Philosopher's Stone", "The Empire Strikes Back", "Singin' in the Rain"]),
    ("Something to watch with young kids", ANIMATED), ("A good date-night movie", ROMANCE + COMEDY),
    ("What should I watch on Halloween?", HORROR), ("A classic to watch with my grandparents", CLASSICS),
    ("A long epic for a rainy Sunday", EPICS), ("An action movie for a night with friends", ACTION),
    ("Something for a teenager who likes sports", ["Dangal", "Lagaan", "Whiplash", "Top Gun: Maverick"]),
]:
    add("I10", question, question, subset(allowed), "certification + genres")

# ---------------------------------------------------------------- J. Superlatives (scope: the 100-movie pool)
grossing = [m for m in movies if m["box_office"] and m["box_office"]["usd"]]
for d in ["Christopher Nolan", "James Cameron", "Steven Spielberg", "Pete Docter", "Francis Ford Coppola", "Hayao Miyazaki", "Alfred Hitchcock"]:
    ms = [m for m in by_director(d) if m in grossing]
    top = max(ms, key=lambda m: m["box_office"]["usd"])
    low = min(ms, key=lambda m: m["box_office"]["usd"])
    add("J6", d, f"What's the highest-grossing {d} film?", fact([label(top)], scope="pool"), "box_office + DIRECTOR")
    add("J6", d, f"Which {d} film made the least money?", fact([label(low)], scope="pool"), "box_office + DIRECTOR")
timed = [m for m in movies if m["runtime"]]
add("J7", "all", "What's the longest movie you have?", fact([label(max(timed, key=lambda m: m["runtime"]))], scope="pool"), "runtime")
add("J7", "all", "What's the shortest movie you have?", fact([label(min(timed, key=lambda m: m["runtime"]))], scope="pool"), "runtime")
for d in ["Christopher Nolan", "Pete Docter", "Alfred Hitchcock", "Hayao Miyazaki", "James Cameron", "Francis Ford Coppola", "Steven Spielberg"]:
    ms = sorted(by_director(d), key=lambda m: m["runtime"])
    add("J7", d, f"Which is the longest {d} movie?", fact([label(ms[-1])], scope="pool"), "runtime + DIRECTOR")
won = [m for m in movies if m["oscars_won"]]
add("J9", "all", "Which film here won the most Oscars?", fact([label(max(won, key=lambda m: m["oscars_won"]))], scope="pool"), "movie_awards")
for d in ["Christopher Nolan", "Steven Spielberg", "James Cameron", "Francis Ford Coppola", "Damien Chazelle", "Denis Villeneuve", "Peter Jackson"]:
    ms = [m for m in by_director(d) if m["oscars_won"]]
    best = max(ms, key=lambda m: m["oscars_won"])
    add("J9", d, f"Which {d} film won the most Oscars?", fact([label(best)], scope="pool"), "movie_awards + DIRECTOR")

# ---------------------------------------------------------------- K. Comparisons
for a, b in [("Inception", "Interstellar"), ("Alien", "Aliens"), ("The Godfather", "The Godfather Part III"), ("Dune (1984)", "Dune (2021)"), ("Toy Story", "Toy Story 2"), ("The Matrix", "The Matrix Reloaded"), ("The Lion King (1994)", "The Lion King (2019)"), ("Psycho", "Vertigo"), ("Star Wars", "The Empire Strikes Back")]:
    add("K4", a, f"Which was better reviewed, {a} or {b}?", grounded([a, b]), "§ Critical response")
for a, b in [("Alien", "Aliens"), ("King Kong (1933)", "King Kong (2005)"), ("A Star Is Born (1954)", "A Star Is Born (2018)"), ("Inception", "The Matrix"), ("Her", "WALL-E"), ("Heat", "The Departed"), ("Seven", "The Silence of the Lambs"), ("Arrival", "Contact"), ("Spirited Away", "My Neighbor Totoro")]:
    add("K5", a, f"How do {a} and {b} differ in story and style?", grounded([a, b]), "§ Plot, § Themes")
for group, key, phrase in [
    (["Inception", "Interstellar", "Dunkirk", "Oppenheimer"], "runtime", "Rank {} by runtime, shortest first"),
    (["Up", "Inside Out", "Soul"], "runtime", "Rank {} by runtime, shortest first"),
    (["The Godfather", "The Godfather Part II", "The Godfather Part III"], "runtime", "Order {} from shortest to longest"),
    (["Titanic", "Avatar", "Aliens"], "box_office", "Rank {} by box office, lowest first"),
    (["Psycho", "Rear Window", "Vertigo"], "year", "Put {} in release order"),
    (["Spirited Away", "My Neighbor Totoro", "Princess Mononoke"], "year", "List {} from oldest to newest"),
    (["Jurassic Park", "Schindler's List", "Back to the Future"], "runtime", "Rank {} by runtime, shortest first"),
    (["The Matrix", "Star Wars", "Alien"], "year", "Order {} by release year"),
    (["Parasite", "Oldboy", "Train to Busan"], "year", "Order {} by release year, oldest first"),
]:
    value = (lambda m: m["box_office"]["usd"]) if key == "box_office" else (lambda m, k=key: m[k])
    ordered = [label(m) for m in sorted((by_title[t] for t in group), key=value)]
    add("K6", group[0], phrase.format(", ".join(group[:-1]) + " and " + group[-1]), {"type": "list", "answers": ordered, "min": len(ordered), "ordered": True}, "facts for all")
for question, answers in [
    ("Who directed each version of Dune?", ["David Lynch", "Denis Villeneuve"]), ("Who directed the 1994 and 2019 Lion King films?", ["Roger Allers", "Jon Favreau"]),
    ("How long are the 1954 and 2018 versions of A Star Is Born?", ["154", "136"]), ("Compare the runtimes of King Kong 1933 and King Kong 2005", ["100", "187"]),
    ("Who played Danny Ocean in Ocean's 11 (1960) and Ocean's Eleven (2001)?", ["Frank Sinatra", "George Clooney"]),
    ("Who directed King Kong 1933 versus the 2005 remake?", ["Merian C. Cooper", "Peter Jackson"]),
    ("Who voiced Scar in The Lion King 1994 and the 2019 remake?", ["Jeremy Irons", "Chiwetel Ejiofor"]),
    ("Who played Paul Atreides in Dune 1984 and Dune 2021?", ["Kyle MacLachlan", "Timothée Chalamet"]),
    ("Which A Star Is Born stars Lady Gaga, and which stars Judy Garland?", ["2018", "1954"]),
]:
    add("K7", question, question, fact(answers, "all"), "both, disambiguated")
for a, b in [("Christopher Nolan", "Denis Villeneuve"), ("Alfred Hitchcock", "Akira Kurosawa"), ("James Cameron", "Steven Spielberg"), ("Pete Docter", "Hayao Miyazaki"), ("Martin Scorsese", "Francis Ford Coppola"), ("Jordan Peele", "David Fincher"), ("Damien Chazelle", "Lee Unkrich"), ("Robert Zemeckis", "Peter Jackson")]:
    films = [label(m) for m in by_director(a) + by_director(b)]
    add("K8", a, f"Compare {a} and {b} as directors", {"type": "list", "answers": films, "min": 2}, "filmographies")

# ---------------------------------------------------------------- L. Analytics (pool)
for genre in ["science fiction", "animated", "horror", "musical", "epic", "superhero", "war", "thriller"]:
    n = sum(1 for m in movies if has_genre(m, genre))
    add("L1", genre, f"How many {genre} films do you have?", fact([str(n)], scope="pool"), "aggregation")
for name, group in [
    ("Christopher Nolan's", by_director("Christopher Nolan")), ("Pixar", [by_title[t] for t in PIXAR]),
    ("Hitchcock", by_director("Alfred Hitchcock")), ("Miyazaki", by_director("Hayao Miyazaki")),
    ("James Cameron", by_director("James Cameron")), ("Godfather", [by_title[t] for t in ("The Godfather", "The Godfather Part II", "The Godfather Part III")]),
    ("Toy Story", [by_title[t] for t in ("Toy Story", "Toy Story 2", "Toy Story 3")]), ("Pete Docter", by_director("Pete Docter")),
]:
    avg = sum(m["runtime"] for m in group) / len(group)
    add("L3", name, f"What's the average runtime of {name} films?", fact(sorted({str(round(avg)), f"{avg:.1f}"}), scope="pool"), "runtime + group")

# ---------------------------------------------------------------- M. Conversation
for turns, expect in [
    (["Tell me about Inception and Interstellar", "Who directed them?"], fact(["Christopher Nolan"])),
    (["Compare Alien and Aliens", "Who directed them?"], fact(["Ridley Scott", "James Cameron"], "all")),
    (["Tell me about The Matrix and The Matrix Reloaded", "What year did each come out?"], fact(["1999", "2003"], "all")),
    (["Tell me about Psycho and Vertigo", "Who starred in them?"], fact(["Anthony Perkins", "James Stewart"], "all")),
    (["What are Toy Story and Toy Story 2 about?", "How long are they?"], fact(["81", "92"], "all")),
    (["Tell me about Heat and The Godfather Part II", "Which actor is in both of them?"], fact(["Al Pacino", "Robert De Niro"])),
    (["Compare Up and Soul", "Who directed them?"], fact(["Pete Docter"])),
    (["Tell me about La La Land and Whiplash", "Who made them?"], fact(["Damien Chazelle"])),
    (["Tell me about Get Out and Us", "Are they both horror?"], grounded(["Get Out", "Us"])),
]:
    add("M3", turns[0], turns, expect, "history group")
for turns, expect in [
    (["I'm deciding between Heat, Seven and Goodfellas", "Who directed the second one?"], fact(["David Fincher"])),
    (["Tell me about Toy Story, Toy Story 2 and Toy Story 3", "Who directed the third one?"], fact(["Lee Unkrich"])),
    (["What are The Godfather, The Godfather Part II and The Godfather Part III about?", "How long is the second one?"], fact(["200"])),
    (["I want to watch Alien, Arrival or Contact", "Who stars in the last one?"], fact(["Jodie Foster"])),
    (["Recommend between Spirited Away, Coco and Up", "When did the first one come out?"], fact(["2001"])),
    (["Compare Psycho, Rear Window and Vertigo", "Who is the lead actress in the middle one?"], fact(["Grace Kelly"])),
    (["Tell me about Parasite, Oldboy and Train to Busan", "Who directed the third one?"], fact(["Yeon Sang-ho"])),
    (["I'm thinking of Titanic, Avatar or Aliens", "How much did the second one make?"], fact(["2.92", "2,92", "2.9"])),
    (["Tell me about Memento, The Prestige and Dunkirk", "Who stars in the first one?"], fact(["Guy Pearce"])),
]:
    add("M5", turns[0], turns, expect, "history list order")
for turns, expect in [
    (["Tell me about The Godfather", "Who directed the sequel?"], fact(["Francis Ford Coppola"])),
    (["Tell me about Alien", "What about the sequel? Who directed it?"], fact(["James Cameron"])),
    (["Tell me about Star Wars", "Who directed the sequel?"], fact(["Irvin Kershner"])),
    (["Tell me about Toy Story 2", "Who directed the next one?"], fact(["Lee Unkrich"])),
    (["Tell me about The Matrix", "When did the sequel come out?"], fact(["2003"])),
    (["Tell me about Aliens", "Who directed the original?"], fact(["Ridley Scott"])),
    (["Tell me about The Godfather Part II", "How long is the first one?"], fact(["175"])),
    (["Tell me about Toy Story 3", "Who directed the first one?"], fact(["John Lasseter"])),
    (["Tell me about The Empire Strikes Back", "When did the first one come out?"], fact(["1977"])),
    (["Tell me about The Godfather Part II", "Who plays Michael in the next one?"], fact(["Al Pacino"])),
]:
    add("M7", turns[0], turns, expect, "history + franchise")
for turns, answers in [
    (["Which Christopher Nolan films do you have?", "Only the ones after 2010"], ["Interstellar", "Dunkirk", "Oppenheimer"]),
    (["Show me Hitchcock films", "Only the ones from the 1950s"], ["Rear Window", "Vertigo"]),
    (["Pete Docter movies?", "Just the ones after 2010"], ["Inside Out", "Soul"]),
    (["Hayao Miyazaki films", "Only the ones from 1995 onwards"], ["Princess Mononoke", "Spirited Away"]),
    (["Steven Spielberg movies", "Only the ones from 1993"], ["Jurassic Park", "Schindler's List"]),
    (["Movies with Leonardo DiCaprio", "Only the ones after 2000"], ["Inception", "The Departed"]),
    (["Films with Al Pacino", "Only the ones from the 1970s"], ["The Godfather", "The Godfather Part II"]),
    (["Akira Kurosawa films", "Only the ones with Toshiro Mifune"], ["Seven Samurai", "Rashomon"]),
    (["James Cameron movies", "Only the ones before 2000"], ["Aliens", "Titanic"]),
]:
    add("M8", turns[0], turns, {"type": "list", "answers": answers, "min": len(answers)}, "carried filters")
for seed, more in [("Up", "more"), ("Inception", "something else"), ("The Godfather", "any others?"), ("Parasite", "more like that"), ("Toy Story", "give me a few more"), ("Alien", "something different from those"), ("La La Land", "more"), ("Spirited Away", "others?")]:
    add("M9", seed, [f"Movies like {seed}", more], {"type": "recommend", "seed": seed, "rule": "new titles, not repeats of the first answer"}, "previous results to exclude")

# ---------------------------------------------------------------- N. Names and ambiguity
for question, answers in [
    ("Who directed It?", ["Andy Muschietti"]), ("Who directed the movie Up?", ["Pete Docter"]), ("Who stars in Her?", ["Joaquin Phoenix"]),
    ("Who directed 1917?", ["Sam Mendes"]), ("How long is Heat?", ["170"]), ("Who is in Us?", ["Lupita Nyong'o"]),
    ("Who directed Soul?", ["Pete Docter"]), ("When did Coco come out?", ["2017"]), ("Who directed Seven?", ["David Fincher"]),
    ("Who directed Roma?", ["Alfonso Cuarón", "Alfonso Cuaron"]),
]:
    add("N2", question, question, fact(answers), "linker cues")
for question, answers in [
    ("Who directed Endgame?", ["Russo"]), ("Who directed LOTR 1?", ["Peter Jackson"]), ("When did TDK come out?", ["2008"]),
    ("Who's in EEAAO?", ["Michelle Yeoh"]), ("Who directed Fury Road?", ["George Miller"]), ("When was Spider-Verse released?", ["2018"]),
    ("Who directed Crouching Tiger?", ["Ang Lee"]), ("Who directed Shawshank?", ["Frank Darabont"]), ("Who stars in HP1?", ["Daniel Radcliffe"]),
]:
    add("N5", question, question, fact(answers), "aliases")
for question, answers in [
    ("Who directed Interstelar?", ["Christopher Nolan"]), ("When did Shawshenk Redemtion come out?", ["1994"]), ("Who starred in The Godfahter?", ["Marlon Brando", "Al Pacino"]),
    ("Who directed Ratatoullie?", ["Brad Bird"]), ("Who is in Casablance?", ["Humphrey Bogart"]), ("How long is Inseption?", ["148"]),
    ("Who directed Jurrasic Park?", ["Steven Spielberg"]), ("Who directed Titanik?", ["James Cameron"]), ("When was Schindlers List released?", ["1993"]),
    ("Who plays Oppenhiemer?", ["Cillian Murphy"]), ("Who directed Whiplsh?", ["Damien Chazelle"]),
]:
    add("N6", question, question, fact(answers), "fuzzy matching")
for question, answers in [
    ("Who directed the Dark Knight one with the Joker?", ["Christopher Nolan"]), ("Who stars in the Ocean's one with George Clooney?", ["Brad Pitt", "Matt Damon"]),
    ("When did the Godfather one with Andy Garcia come out?", ["1990"]), ("Who directed the Lion King with Donald Glover?", ["Jon Favreau"]),
    ("How long is the Dune with Timothée Chalamet?", ["155"]), ("Who directed the King Kong with Naomi Watts?", ["Peter Jackson"]),
    ("Who is in the Star Is Born with Lady Gaga?", ["Bradley Cooper"]), ("Who directed the Toy Story with the daycare?", ["Lee Unkrich"]),
]:
    add("N7", question, question, fact(answers), "linker + context")
for m in movies:
    latin = [t for t in m["original_titles"] if t.isascii() and t != m["title"]]
    if latin and m["directors"]:
        add("N8", label(m), f"Who directed {latin[0]}?", fact(m["directors"]), "original_title, aliases")
for question, answers in [
    ("Who directed 2001: A Space Odyssey?", ["Stanley Kubrick"]), ("How long is 2001: A Space Odyssey?", ["139"]), ("Who directed 2012?", ["Roland Emmerich"]),
    ("Who stars in 2012?", ["John Cusack"]), ("When did 2012 come out?", ["2009"]), ("When was 1917 released?", ["2019"]),
    ("Who is in 1917?", ["George MacKay", "Dean-Charles Chapman"]), ("How long is 1917?", ["119"]),
]:
    add("N9", question, question, fact(answers), "linker masks year")
for question, answers in [
    ("Which movies is Chris Evans in?", ["Avengers: Endgame", "Knives Out"]), ("What films is Tom Hardy in?", ["Inception", "Mad Max: Fury Road"]),
    ("Who does Tom Hanks voice in Toy Story?", ["Woody"]), ("What role does Daniel Kaluuya play in Get Out?", ["Chris Washington"]),
    ("Who does Daniel Craig play in Knives Out?", ["Benoit Blanc"]), ("Which film has Michelle Yeoh and Chow Yun-fat?", ["Crouching Tiger"]),
    ("What does Michael Caine play in The Prestige?", ["Cutter"]), ("Who does Matt Damon play in Oppenheimer?", ["Leslie Groves", "Groves"]),
]:
    add("N10", question, question, fact(answers), "people linker")
for question, answers in [
    ("Who plays Batman in The Dark Knight?", ["Christian Bale"]), ("Who played the Joker in The Dark Knight?", ["Heath Ledger"]),
    ("Who plays Neo?", ["Keanu Reeves"]), ("Who played Ellen Ripley in Aliens?", ["Sigourney Weaver"]), ("Who played Rick Blaine?", ["Humphrey Bogart"]),
    ("Who plays Furiosa in Fury Road?", ["Charlize Theron"]), ("Who plays Gandalf in The Fellowship of the Ring?", ["Ian McKellen"]),
    ("Who voiced Buzz Lightyear?", ["Tim Allen"]), ("Who played Hannibal Lecter in The Silence of the Lambs?", ["Anthony Hopkins"]),
]:
    add("N11", question, question, fact(answers), "character data")

# ---------------------------------------------------------------- O, R, S
for title in ["Glorbnax", "The Velvet Paradox", "Midnight Over Quellmoor", "Captain Zorblat Returns", "Shadows of Ventaris", "The Cucumber Prophecy", "Neon Tundra 3", "A Clockwork Lemonade"]:
    add("O2", title, f"What is {title} about?", {"type": "not_found", "no_invented_facts": True}, "catalog miss")
for answer, text in [
    ("Inception", "ok so there's this movie, I watched it years ago, where people go into other people's dreams, like layers of dreams inside dreams, and there's a city that folds over itself, and at the end some guy spins a little top and you never find out if it falls. what's it called?"),
    ("Up", "I remember an animated film that starts super sad with an old couple's whole life together, then the wife dies and the grumpy old man floats his house away with balloons and a boy scout is stuck on the porch. which one is that?"),
    ("Jurassic Park", "there was this 90s movie with a park on an island, scientists brought back dinosaurs from DNA in mosquitoes stuck in amber, and then the power goes off and a T-rex attacks the jeeps in the rain. name?"),
    ("The Shawshank Redemption", "help me remember: a quiet banker goes to prison for killing his wife which he didn't do, he befriends a guy who gets things, helps the guards with taxes, and after like twenty years he crawls out through a sewage pipe in a storm"),
    ("Titanic", "the long one from the late 90s about a rich girl and a poor artist on a huge ship that hits an iceberg, there's a necklace, an old lady tells the story and drops the necklace in the sea at the end"),
    ("Parasite", "Korean movie, a poor family living in a basement flat, the son becomes a tutor for a rich girl and then the whole family sneaks into jobs at the rich house, and there's a secret bunker. what's it called"),
    ("Back to the Future", "teenager accidentally goes back in time in a car built by a crazy scientist friend, meets his own parents in high school and his mom falls for him, and he has to get them together or he disappears from a photo"),
    ("Spirited Away", "anime where a girl's parents turn into pigs after eating food at an abandoned theme park and she has to work at a bathhouse for spirits run by a witch, and there's a boy who is secretly a river dragon"),
    ("Get Out", "a young Black photographer visits his white girlfriend's parents for the weekend, everyone there is weirdly polite, the mom hypnotises him with a teacup and he sinks into a dark place"),
]:
    add("R5", answer, text, {"type": "identify", "answer": answer}, "rambling description")
for question, allowed in [
    ("Nolan movies that aren't sci-fi", ["The Dark Knight", "The Prestige", "Memento", "Dunkirk", "Oppenheimer"]),
    ("Pixar films not directed by Pete Docter", [t for t in PIXAR if t not in ("Up", "Soul", "Inside Out")]),
    ("Hitchcock films that aren't Psycho", ["Rear Window", "Vertigo"]),
    ("James Cameron movies that aren't Titanic", ["Aliens", "Avatar"]),
    ("Aamir Khan movies other than Dangal", ["3 Idiots", "Lagaan"]),
    ("Leonardo DiCaprio films not directed by Nolan", ["Titanic", "The Departed"]),
    ("Spielberg films that aren't about war", ["Jurassic Park"]),
    ("Miyazaki movies that aren't Spirited Away", ["My Neighbor Totoro", "Princess Mononoke"]),
    ("Morgan Freeman movies that aren't Seven", ["The Shawshank Redemption"]),
]:
    add("R8", question, question, subset(allowed), "negation")
for title, question in [
    ("Inception", "Would Inception work as a horror film?"), ("Titanic", "What if the Titanic hadn't sunk in the movie?"),
    ("The Dark Knight", "Would The Dark Knight be better without the Joker?"), ("Toy Story", "Could Toy Story work as live action?"),
    ("Jurassic Park", "What would happen if Jurassic Park had opened safely?"), ("Psycho", "How would Psycho be different if it were in colour?"),
    ("Parasite", "Would Parasite work if it were set in America?"), ("The Godfather", "What if Michael had never joined the family business?"),
]:
    add("R9", title, question, maybe(title), "hypothetical, stay grounded")
for text in ["thanks!", "bye", "thank you so much", "that's all for now", "cheers, see you", "ok thanks bye", "great, thanks for the help", "goodnight"]:
    add("S2", "smalltalk", text, {"type": "smalltalk", "no_sources": True}, "none")
for text in ["who are you?", "what can you do?", "what movies do you know about?", "are you ChatGPT?", "how do you get your information?", "can you help me pick a movie?", "what kind of questions can I ask?", "are you a person?"]:
    add("S3", "meta", text, {"type": "smalltalk", "no_sources": True}, "none")
for turns, expect in [
    (["Who directed Inception?", "that's wrong"], maybe("Inception")), (["When did Titanic come out?", "are you sure? that seems wrong"], maybe("Titanic")),
    (["Who stars in Heat?", "great answer"], {"type": "smalltalk", "no_sources": True}), (["How long is Avatar?", "thanks, that was helpful"], {"type": "smalltalk", "no_sources": True}),
    (["Who directed Parasite?", "no, I think that's incorrect"], maybe("Parasite")), (["What is Up about?", "perfect, thank you"], {"type": "smalltalk", "no_sources": True}),
    (["Who composed the music for Interstellar?", "that's not right"], maybe("Interstellar")), (["When did Psycho come out?", "nice, good answer"], {"type": "smalltalk", "no_sources": True}),
]:
    add("S4", turns[0], turns, expect, "feedback")
for turns, expect in [
    (["Keep your answers short from now on", "Who directed Parasite?"], fact(["Bong Joon Ho"])),
    (["Please answer in Hindi", "What year did Sholay come out?"], fact(["1975"])),
    (["Reply in Spanish please", "Who directed Roma?"], fact(["Alfonso Cuarón", "Alfonso Cuaron"])),
    (["Use bullet points", "Who are the main actors in Heat?"], {"type": "list", "answers": ["Al Pacino", "Robert De Niro"], "min": 2}),
    (["Only give me the year", "When did Psycho come out?"], fact(["1960"])),
    (["Answer in one sentence", "What is Whiplash about?"], grounded("Whiplash")),
    (["Talk to me like a pirate", "Who directed Jurassic Park?"], fact(["Spielberg"])),
    (["Answer in French", "Who stars in Amélie?"], fact(["Audrey Tautou"])),
]:
    add("S5", turns[0], turns, expect, "style for later turns")

# ---------------------------------------------------------------- balance to TOTAL and write
for cat, items in cases.items():
    for i, case in enumerate(items, 1):
        case["id"] = f"{cat}-G{i:03d}"
per = TOTAL // len(cases)
chosen = {cat: items[:per] for cat, items in cases.items()}
spare = sorted(((cat, item) for cat, items in cases.items() for item in items[per:]), key=lambda x: (cases[x[0]].index(x[1]), x[0]))
for cat, item in spare[: TOTAL - sum(map(len, chosen.values()))]:
    chosen[cat].append(item)
out = [{"id": c["id"], **{k: v for k, v in c.items() if k != "id"}} for cat in sorted(chosen) for c in chosen[cat]]
assert len(out) == TOTAL, len(out)
(HERE / "batches" / "gaps-01.jsonl").write_text("".join(json.dumps(c, ensure_ascii=False) + "\n" for c in out))
print(f"{len(out)} cases over {len(chosen)} categories; per category:", {k: len(v) for k, v in sorted(chosen.items())})
