import React from 'react';
import { FiShield, FiCloudOff, FiUserCheck } from 'react-icons/fi';

export default function Footer() {
  return <footer className="foot">
    <div><span><FiShield/> Encrypted transfers</span><span><FiCloudOff/> No cloud file storage</span><span><FiUserCheck/> No sign-up</span></div>
    <small>Built by Akash Yadav</small>
  </footer>;
}
