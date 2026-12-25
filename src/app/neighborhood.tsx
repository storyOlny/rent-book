export default function Neighborhood() {
  return (
    <svg
      className="illustration"
      viewBox="0 0 540 400"
      aria-hidden="true"
      preserveAspectRatio="xMidYMax meet"
      fill="none"
    >
      <circle cx="344" cy="128" r="92" fill="#f5b471" />
      <circle cx="344" cy="128" r="107" stroke="#f8c694" strokeWidth=".8" />
      <path d="M7 263c84-70 175-97 263-53s163-32 270-28v199H0z" fill="#b0ccbb" />
      <path d="M0 252c140 17 199 82 334 38s138-53 206-62v170H0z" fill="#75a59c" />
      <g fill="#fff9ec">
        <path d="M14 104h170a20 20 0 0 0-25-14 31 31 0 0 0-58-5 22 22 0 0 0-29 12c-18-9-29-6-38 3zM409 94h121c-9-7-15-8-25-7a24 24 0 0 0-45-6 18 18 0 0 0-27 10z" />
      </g>
      <g stroke="#204d4c" strokeWidth="2.6" strokeLinecap="round">
        <path d="M204 56q9-3 17 7 6-10 15-10M238 80q5-1 11 5 6-8 13-7M167 151q6-1 12 6 5-7 11-6" />
      </g>
      <path
        d="M0 295h49v-19h20v-35h16v-12h12v12h18v17h39v53H0zm416 15v-57h34v-39h30v32h24v-14h22v32h14v46z"
        fill="#f8e0bb"
      />
      <path d="M478 303v-70l-16-16-19 16v70" fill="#ed9d6c" />
      <path d="M302 377V169l65-48 65 48v208z" fill="#d47953" />
      <path d="M352 377V167l48-36 49 36v210z" fill="#e88c5a" />
      <path d="M367 121h35l53 47h-30z" fill="#813f32" />
      <path d="M421 369V189h-84v180z" fill="#ffdbab" />
      {[0, 1, 2].map((i) => (
        <g key={i} transform={'translate(363 ' + (196 + i * 51) + ')'}>
          <rect width="24" height="31" fill="#28605e" />
          <rect x="33" width="15" height="31" fill="#bf704a" />
          <rect x="61" width="12" height="31" fill="#944733" />
          <path d="M11 0v31M0 10h24" stroke="#fde4c0" strokeWidth="2" />
          <path d="M-3 31h55" stroke="#c87751" strokeWidth="4" />
        </g>
      ))}
      <path d="M133 372V136h129v236z" fill="#eaa06b" />
      <path d="M237 366V129l60-47 58 47v237z" fill="#fff0ce" />
      <path d="M122 139l66-54h111l-59 54z" fill="#d96844" />
      <path d="M236 141l61-55 64 54" stroke="#944532" strokeWidth="9" strokeLinejoin="round" />
      <path d="M182 109V74h22v17z" fill="#b45235" />
      <rect x="179" y="71" width="28" height="6" fill="#803f31" />
      <path d="M133 140h104v13l-104-7z" fill="#c9774c" />
      <circle cx="297" cy="126" r="15" fill="#c86a42" />
      <circle cx="297" cy="126" r="11" fill="#2d605c" />
      <path d="M297 115v22m-11-11h22" stroke="#fff0ce" strokeWidth="2" />
      {[0, 1, 2].map((i) => (
        <g key={i} transform={'translate(148 ' + (163 + i * 57) + ')'}>
          {[0, 1].map((j) => (
            <g key={j} transform={'translate(' + j * 43 + ' 0)'}>
              <path d="M0 35V10c0-14 25-14 25 0v25z" fill="#67483c" />
              <rect x="5" y="9" width="17" height="26" fill={i === 1 ? '#f3cc8d' : '#427775'} />
              <path d="M13 7v28M2 19h20" stroke="#f0b27b" strokeWidth="2" />
              <path d="M-3 36h31" stroke="#f9d5aa" strokeWidth="4" />
            </g>
          ))}
        </g>
      ))}
      {[0, 1].map((i) => (
        <g key={i} transform={'translate(254 ' + (160 + i * 67) + ')'}>
          {[0, 1].map((j) => (
            <g key={j} transform={'translate(' + j * 49 + ' 0)'}>
              <rect width="34" height="44" rx="1" fill="#cf8752" />
              <rect x="4" y="4" width="27" height="40" fill="#265558" />
              <path d="M17 5v38M4 16h27" stroke="#ffebc9" strokeWidth="2" />
              <path d="M7 4v36l8-36" fill="#f9dcb2" />
            </g>
          ))}
          <path d="M-5 48H88v7H3z" fill="#db905a" />
          <g stroke="#4c6255" strokeWidth="2">
            <path d="M-6 30h95M-6 46h95" />
            {Array.from({ length: 11 }, (_, k) => (
              <path key={k} d={'M' + (k * 9 - 4) + ' 30v16'} />
            ))}
          </g>
          <path d="M-9 47h100" stroke="#b5523a" strokeWidth="5" />
          <path d="M60 40q-18-14-6-18l9 9q-3-20 4-19t2 20q10-13 14-8t-10 16" fill="#648b5c" />
          <path d="M56 37h20l-3 8H59" fill="#dd7444" />
        </g>
      ))}
      <path d="M269 366v-43a28 28 0 0 1 56 0v43" fill="#d89360" />
      <path d="M275 366v-43a22 22 0 0 1 44 0v43" fill="#16464a" />
      <path d="M297 363v-61m-22 22h44" stroke="#56827d" strokeWidth="3" />
      <circle cx="291" cy="342" r="2.5" fill="#ffca7b" />
      <path d="M266 362h62m-69 8h76" stroke="#aa6446" strokeWidth="7" />
      <g>
        {[
          [116, 211, 1.15],
          [65, 257, 0.8],
          [455, 224, 1.03],
          [486, 296, 0.73],
          [367, 279, 0.65],
        ].map(([x, y, s], i) => (
          <g key={i} transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}>
            <path d="M0 122c-38 0-13-132 0-132s37 132 0 132" fill={i % 2 ? '#4b816c' : '#235959'} />
            <path d="M0 136V28" stroke="#174647" strokeWidth="3" />
            <path d="M-11 73 0 88l12-25" stroke="#174647" strokeWidth="3" />
          </g>
        ))}
      </g>
      <path
        d="M0 370v-38q19-35 55-11c16-31 53-27 64 9q23-13 46 7 30-32 66-5 24-10 35 35h62q19-45 59-24 19-28 47-15 41-36 74 2 11-10 32-10v67H0z"
        fill="#35736a"
      />
      <path
        d="M0 372q29-36 61-17 48-42 92-1 58-22 80 6l36 9h58q27-32 58-10 46-39 83-7 32-16 72 3v45H0"
        fill="#183f42"
      />
      <path d="M268 366h59l47 34H220z" fill="#f1bd87" />
      <path d="M226 395h138m-122-11h110m-99-8h85" stroke="#d9935f" strokeWidth="2" />
    </svg>
  )
}
