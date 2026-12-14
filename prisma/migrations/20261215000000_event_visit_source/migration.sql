-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "sourceEventId" TEXT;

-- CreateIndex
CREATE INDEX "Event_sourceEventId_idx" ON "Event"("sourceEventId");

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_sourceEventId_fkey" FOREIGN KEY ("sourceEventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
