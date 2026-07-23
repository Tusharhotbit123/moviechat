ALTER TABLE movies
  ADD COLUMN country VARCHAR(120),
  ADD COLUMN certification VARCHAR(50),
  ADD COLUMN collection VARCHAR(255);

CREATE INDEX movies_country_idx ON movies(country);
CREATE INDEX movies_collection_idx ON movies(collection);
