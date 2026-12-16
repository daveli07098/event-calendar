-- AlterTable
ALTER TABLE "EventBookmark" ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'want',
ADD COLUMN     "pricePaid" DECIMAL(10,2),
ADD COLUMN     "currency" TEXT,
ADD COLUMN     "seat" TEXT,
ADD COLUMN     "quantity" INTEGER,
ADD COLUMN     "note" TEXT;
