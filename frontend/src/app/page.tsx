import { Footer, PromoStrip, StorefrontHeader } from '@/shared/components/layout';
import { HomeHero } from './_home/HomeHero';
import { LiveShowtimeRibbon } from './_home/LiveShowtimeRibbon';
import { FeaturedCollections } from './_home/FeaturedCollections';
import { CuratedPicks } from './_home/CuratedPicks';
import { StoryBlock } from './_home/StoryBlock';
import { NewsletterBlock } from './_home/NewsletterBlock';

export default function HomePage() {
    return (
        <>
            <PromoStrip />
            <StorefrontHeader />
            <main>
                <HomeHero />
                <LiveShowtimeRibbon />
                <FeaturedCollections />
                <CuratedPicks />
                <StoryBlock />
                <NewsletterBlock />
            </main>
            <Footer />
        </>
    );
}
