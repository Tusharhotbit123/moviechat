CREATE TYPE "MoviePersonRole" AS ENUM ('DIRECTOR', 'ACTOR', 'WRITER', 'PRODUCER', 'EDITOR', 'COMPOSER', 'CINEMATOGRAPHER');

CREATE TABLE movies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title VARCHAR(500) NOT NULL,
  original_title VARCHAR(500), overview TEXT, release_date DATE, release_year INTEGER,
  runtime_minutes INTEGER, language VARCHAR(120), budget BIGINT, box_office BIGINT,
  wikipedia_url TEXT NOT NULL UNIQUE, created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX movies_title_idx ON movies(title);
CREATE INDEX movies_release_year_idx ON movies(release_year);
CREATE INDEX movies_language_idx ON movies(language);

CREATE TABLE genres (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(120) NOT NULL UNIQUE);
CREATE TABLE movie_genres (
  movie_id UUID NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  genre_id UUID NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (movie_id, genre_id)
);
CREATE INDEX movie_genres_genre_id_idx ON movie_genres(genre_id);

CREATE TABLE people (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(255) NOT NULL UNIQUE);
CREATE TABLE movie_people (
  movie_id UUID NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  role "MoviePersonRole" NOT NULL,
  PRIMARY KEY (movie_id, person_id, role)
);
CREATE INDEX movie_people_person_id_role_idx ON movie_people(person_id, role);

CREATE TABLE awards (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(255) NOT NULL UNIQUE);
CREATE TABLE movie_awards (
  movie_id UUID NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
  award_id UUID NOT NULL REFERENCES awards(id) ON DELETE CASCADE,
  category VARCHAR(255) NOT NULL, won BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (movie_id, award_id, category)
);
CREATE INDEX movie_awards_award_id_idx ON movie_awards(award_id);

ALTER TABLE knowledge_documents ADD COLUMN movie_id UUID;
ALTER TABLE knowledge_documents ADD CONSTRAINT knowledge_documents_movie_id_fkey
  FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE SET NULL;
CREATE INDEX knowledge_documents_movie_id_idx ON knowledge_documents(movie_id);
