import { ContinueCard } from "@/components/continue-card";
import { Row } from "@/components/row";
import { useT } from "@/lib/i18n";
import { useKidsContinue } from "./use-kids-continue";

/** A child's Kids page is their Home, so what they began is found again here. */
export function KidsContinue() {
  const t = useT();
  const items = useKidsContinue();
  if (items.length === 0) return null;
  return (
    <Row
      title={t("Continue Watching")}
      titleClassName="text-[#0e3a43]"
      titleScale={1.28}
      min={260}
      shape="landscape"
      scrollKey="kids:cw"
      scrollAnchorKey={items[0]._id}
    >
      {items.map((item) => (
        <ContinueCard key={item._id} item={item} />
      ))}
    </Row>
  );
}
