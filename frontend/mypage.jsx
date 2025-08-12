// src/pages/MyPage.js 
// API 호출 코드
import { useEffect, useState } from 'react';

export default function MyPage() {
  const [data, setData] = useState(null);

  useEffect(() => {
    // 서버에서 토큰을 쿠키에 저장하는 방식이면 credentials 옵션 추가
    fetch('http://localhost:4000/api/mypage', {
      method: 'GET',
      credentials: 'include', // 쿠키로 인증 시
      headers: {
        // JWT 토큰을 직접 헤더로 보낼 경우
        // 'Authorization': `Bearer ${localStorage.getItem('token')}`
      }
    })
    .then(res => res.json())
    .then(setData);
  }, []);

  if (!data) return <div>Loading...</div>;
  return (
    <div>
      <h2>마이페이지</h2>
      <p>이름: {data.profile.name}</p>
      <p>이메일: {data.profile.email}</p>
    </div>
  );
}
