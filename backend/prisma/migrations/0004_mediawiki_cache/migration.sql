CREATE TABLE "mediawiki_api_cache" (
  "key" CHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mediawiki_api_cache_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "mediawiki_api_cache_expires_at_idx" ON "mediawiki_api_cache"("expires_at");
