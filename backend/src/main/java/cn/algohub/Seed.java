package cn.algohub;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.boot.*;
import com.fasterxml.jackson.databind.node.*;
import java.time.*;
import java.util.*;

@Component
class Seed implements ApplicationRunner {
    final Arena arena;
    Seed(Arena a,Accounts auth,org.springframework.jdbc.core.JdbcTemplate db){arena=a;this.auth=auth;this.db=db;}
    final Accounts auth; final org.springframework.jdbc.core.JdbcTemplate db;
    @Transactional
    public void run(ApplicationArguments args){
        if(db.queryForObject("select count(*) from sys_user",Integer.class)>0)return;
        String[] names={"","ArenaCoder","NorthWind","BlueShift","Koi","MintTea","Pine","Bitwise","Rook","Echo","Nimbus","Juniper","Lumen"};
        var password=auth.encoder.encode("AlgoHub2026!");
        for(int i=1;i<=38;i++){
            String role=switch(i){case 3,36,37->"coach";case 4,38->"admin";case 2,8,9->"ta";default->"member";};
            String state=switch(i){case 5->"pending";case 6->"suspended";case 7->"disabled";default->"active";};
            db.update("insert into sys_user values(?,?,?,?,?)","u"+i,i<13?names[i]:"Coder"+i,password,role,state);
        }
        String[] topics={"基础模拟","二分查找","贪心策略","动态规划","树与图","数论","数据结构","字符串","搜索剪枝","综合训练"};
        for(int i=1;i<=10;i++){
            db.update("insert into training_task values(?,?)",i,topics[i-1]);
            for(int j=10;j<25;j++)db.update("insert into training_record values(?,?,?)",i,"u"+j,(i*j+3)%9);
        }
        String[] titles={"校队冬季选拔赛","新生程序设计挑战赛","算法基础训练赛","团队协作邀请赛","集训队积分赛"};
        for(int i=0;i<5;i++){
            String cid="c-hub"+i;
            Instant start=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MINUTES).plusSeconds(new int[]{604800,1209600,-86400,-604800,-1209600}[i]);
            ObjectNode c=arena.parse("""
                {"ownerId":"u3","lifecycle":"published","collaborators":[],"slots":[],"teams":[],"notes":[],"events":[],"grants":[],"rejudged":{},
                "settings":{"durationMinutes":180,"freezeMinutes":30,"wrongPenalty":20,"lastAcceptedRule":"millisecond",
                "allowedGroupIds":[],"visibilityScope":"public","minTeamSize":1,"maxTeamSize":3,"allowUnofficial":true,
                "allowUpsolve":true,"requireApproval":true,"rated":false,"showStarsInReplay":true}}
                """);
            c.put("id",cid);
            ((ObjectNode)c.get("settings")).put("name",titles[i]).put("startTime",start.toString())
               .put("registrationStart",start.minusSeconds(2592000).toString()).put("registrationEnd",start.toString());
            for(int n=1;n<=3;n++)((ArrayNode)c.get("slots")).addObject().put("problemId","T100"+n).put("revisionId",1).put("visibility","public").put("selectedBy","u3");
            if(i>=2)c.put("stage","final");
            for(int j=0;j<(i<2?4:10);j++){
                String tid="squad"+j;
                var team=((ArrayNode)c.get("teams")).addObject().put("id",tid).put("name","集训队"+(j+1)+"组").put("captainId","u"+(10+j*2)).put("status",i<2&&j==0?"pending":"approved").put("starred",false);
                team.putArray("memberIds").add("u"+(10+2*j)).add("u"+(11+2*j));
                if(i>=2)db.update("insert into contest_result values(?,?,?,?,?)",cid,tid,3-j/4,85+13*j+i,j<2?"一等奖":j<5?"二等奖":"优胜奖");
            }
            arena.persist(c,0);
        }
    }
}
