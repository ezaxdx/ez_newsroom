// 관리자 화면 공통 부품 스타일(.adm-*)은 여기서만 불러온다 — 공개 뉴스룸 화면에는 내려가지 않는다.
// (색·모서리 같은 기본 토큰은 globals.css 에 있어 관리자·공개 화면이 함께 쓴다)
import "./admin-ui.css";

export default function AdminTemplate({ children }: { children: React.ReactNode }) {
  return children;
}
